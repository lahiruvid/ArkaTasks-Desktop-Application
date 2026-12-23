//! Saves files that the app has made (reports, backups) where the owner wants them. A download
//! link of a web page does nothing in this window, so Windows asks for the place instead. The
//! page never gets a path to write to: it hands over the content, and the owner chooses.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};

const MOST_FILES: usize = 200;
const LONGEST_NAME: usize = 120;

/// The only kinds of files the app makes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Pdf,
    Json,
}

impl FileKind {
    fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Json => "json",
        }
    }

    fn fits(self, content: &[u8]) -> bool {
        match self {
            Self::Pdf => content.starts_with(b"%PDF-"),
            Self::Json => content.starts_with(b"{"),
        }
    }

    /// The path with this kind's extension, whatever the owner typed.
    fn with_extension(self, path: PathBuf) -> PathBuf {
        let fits = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(self.extension()));
        if fits {
            return path;
        }
        let mut name = path.into_os_string();
        name.push(".");
        name.push(self.extension());
        name.into()
    }
}

/// A file as the page hands it over.
#[derive(Deserialize)]
pub struct NewFile {
    /// Without extension.
    name: String,
    kind: FileKind,
    /// Base64
    content: String,
}

/// A file that is checked and ready to be written.
#[derive(Debug, PartialEq, Eq)]
struct ReadyFile {
    name: String,
    kind: FileKind,
    content: Vec<u8>,
}

/// Where the files are now, in words for the owner.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Saved {
    /// Name of the only file. `None`: there are several.
    file: Option<String>,
    folder: String,
}

/// What "Open" opens: the file or folder that was saved last. The page cannot choose it.
#[derive(Default)]
pub struct LastSaved(Mutex<Option<PathBuf>>);

impl LastSaved {
    fn put(&self, path: PathBuf) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
    }

    pub fn get(&self) -> Option<PathBuf> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

/// Asks for one file name, or for one folder when there are several files. `None`: the owner
/// closed the question, and nothing is saved.
pub async fn save(window: &WebviewWindow, files: Vec<NewFile>) -> Result<Option<Saved>, String> {
    let files = check(files)?;
    let app = window.app_handle();
    let (target, saved) = if let [file] = files.as_slice() {
        let Some(path) = ask::for_file(window, file).await else {
            return Ok(None);
        };
        let path = file.kind.with_extension(path);
        write(&path, &file.content)?;
        let saved = Saved {
            file: Some(name_of(&path)),
            folder: name_of(path.parent().unwrap_or(&path)),
        };
        (path, saved)
    } else {
        let Some(folder) = ask::for_folder(window).await else {
            return Ok(None);
        };
        for file in &files {
            write(&free_path(&folder, file), &file.content)?;
        }
        let saved = Saved {
            file: None,
            folder: name_of(&folder),
        };
        (folder, saved)
    };
    tracing::info!(files = files.len(), "files saved");
    app.state::<LastSaved>().put(target);
    Ok(Some(saved))
}

/// Opens what was saved last with the program that Windows uses for it.
pub fn open_last(app: &AppHandle) -> Result<(), String> {
    let path = app
        .state::<LastSaved>()
        .get()
        .ok_or("Nothing was saved yet.")?;
    open(&path).map_err(|error| {
        tracing::warn!(%error, "could not open a saved file");
        "The file could not be opened. Open it from its folder.".to_owned()
    })
}

fn check(files: Vec<NewFile>) -> Result<Vec<ReadyFile>, String> {
    if files.is_empty() || files.len() > MOST_FILES {
        return Err("There is nothing to save.".into());
    }
    files
        .into_iter()
        .map(|file| {
            let content = STANDARD
                .decode(file.content)
                .ok()
                .filter(|content| file.kind.fits(content))
                .ok_or("The file could not be made.")?;
            Ok(ReadyFile {
                name: safe_name(&file.name),
                kind: file.kind,
                content,
            })
        })
        .collect()
}

/// A name that Windows accepts, and that is never a path.
fn safe_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .take(LONGEST_NAME)
        .collect();
    let name = name.trim_matches([' ', '.']);
    if name.is_empty() {
        "ArkaTasks".into()
    } else {
        name.into()
    }
}

/// In a chosen folder nobody was asked about files that are there already, so they stay.
fn free_path(folder: &Path, file: &ReadyFile) -> PathBuf {
    let extension = file.kind.extension();
    let first = folder.join(format!("{}.{extension}", file.name));
    std::iter::once(first)
        .chain((2..).map(|n| folder.join(format!("{} ({n}).{extension}", file.name))))
        .find(|path| !path.exists())
        .unwrap_or_else(|| folder.join(&file.name))
}

fn write(path: &Path, content: &[u8]) -> Result<(), String> {
    std::fs::write(path, content).map_err(|error| {
        tracing::warn!(%error, "could not save a file");
        reason(&error).to_owned()
    })
}

fn reason(error: &io::Error) -> &'static str {
    /// ERROR_SHARING_VIOLATION
    const OPEN_IN_ANOTHER_PROGRAM: i32 = 32;
    if cfg!(windows) && error.raw_os_error() == Some(OPEN_IN_ANOTHER_PROGRAM) {
        return "The file is open in another program. Close it or choose another name.";
    }
    match error.kind() {
        io::ErrorKind::PermissionDenied => {
            "Windows does not allow this folder. Choose another one."
        }
        io::ErrorKind::StorageFull => "The disk is full.",
        _ => "Choose another folder and try again.",
    }
}

fn name_of(path: &Path) -> String {
    let name = path.file_name().unwrap_or(path.as_os_str());
    name.to_string_lossy().into_owned()
}

#[cfg(not(feature = "e2e"))]
fn open(path: &Path) -> Result<(), String> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
}

/// The tests have no program for PDF files.
#[cfg(feature = "e2e")]
fn open(path: &Path) -> Result<(), String> {
    std::fs::read(path).map(drop).map_err(|e| e.to_string())
}

/// The questions of Windows.
#[cfg(not(feature = "e2e"))]
mod ask {
    use super::*;
    use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
    use tokio::sync::oneshot;

    fn dialog(window: &WebviewWindow) -> FileDialogBuilder<tauri::Wry> {
        let dialog = window.dialog().file().set_parent(window);
        match window.path().document_dir() {
            Ok(documents) => dialog.set_directory(documents),
            Err(_) => dialog,
        }
    }

    async fn answer(receiver: oneshot::Receiver<Option<FilePath>>) -> Option<PathBuf> {
        receiver.await.ok().flatten()?.into_path().ok()
    }

    pub async fn for_file(window: &WebviewWindow, file: &ReadyFile) -> Option<PathBuf> {
        let extension = file.kind.extension();
        let (sender, receiver) = oneshot::channel();
        dialog(window)
            .add_filter(extension.to_uppercase(), &[extension])
            .set_file_name(format!("{}.{extension}", file.name))
            .save_file(move |path| drop(sender.send(path)));
        answer(receiver).await
    }

    pub async fn for_folder(window: &WebviewWindow) -> Option<PathBuf> {
        let (sender, receiver) = oneshot::channel();
        dialog(window)
            .set_title("Choose a folder for the files")
            .pick_folder(move |path| drop(sender.send(path)));
        answer(receiver).await
    }
}

/// The tests cannot press the buttons of a system window: the folder "saved" is the answer.
/// Without that folder it is as if the owner had pressed "Cancel".
#[cfg(feature = "e2e")]
mod ask {
    use super::*;

    pub async fn for_file(window: &WebviewWindow, file: &ReadyFile) -> Option<PathBuf> {
        Some(for_folder(window).await?.join(&file.name))
    }

    pub async fn for_folder(window: &WebviewWindow) -> Option<PathBuf> {
        let folder = window.path().app_local_data_dir().ok()?.join("saved");
        folder.is_dir().then_some(folder)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_file(name: &str, kind: FileKind, content: &str) -> NewFile {
        NewFile {
            name: name.into(),
            kind,
            content: STANDARD.encode(content),
        }
    }

    #[test]
    fn only_the_files_of_the_app_are_saved() {
        let ok = check(vec![
            new_file("Report", FileKind::Pdf, "%PDF-1.3 ..."),
            new_file("Backup", FileKind::Json, "{}"),
        ]);
        assert_eq!(ok.unwrap().len(), 2);
        for bad in [
            vec![],
            vec![new_file("Report", FileKind::Pdf, "MZ")],
            vec![new_file("Backup", FileKind::Json, "@echo off")],
            vec![NewFile {
                content: "not base64!".into(),
                ..new_file("Report", FileKind::Pdf, "")
            }],
        ] {
            assert!(check(bad).is_err());
        }
    }

    #[test]
    fn a_name_is_never_a_path() {
        for (name, expected) in [
            ("Owner One_detail", "Owner One_detail"),
            ("../../Startup/x", "-..-Startup-x"),
            ("C:\\Windows\\x", "C--Windows-x"),
            ("Dal 1/12: \"tutto\"?", "Dal 1-12- -tutto--"),
            (" .. ", "ArkaTasks"),
        ] {
            assert_eq!(safe_name(name), expected);
        }
        assert_eq!(safe_name(&"é".repeat(500)).chars().count(), LONGEST_NAME);
    }

    #[test]
    fn the_extension_is_always_the_right_one() {
        for (typed, expected) in [
            ("a.pdf", "a.pdf"),
            ("a.PDF", "a.PDF"),
            ("a", "a.pdf"),
            ("Dec. 2026", "Dec. 2026.pdf"),
            ("a.exe", "a.exe.pdf"),
        ] {
            assert_eq!(
                FileKind::Pdf.with_extension(typed.into()),
                Path::new(expected)
            );
        }
    }

    #[test]
    fn files_that_are_there_stay() {
        let folder = std::env::temp_dir().join(format!("arkatasks-save-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let [file] = check(vec![new_file("Report", FileKind::Pdf, "%PDF-1")])
            .unwrap()
            .try_into()
            .unwrap();
        for expected in ["Report.pdf", "Report (2).pdf", "Report (3).pdf"] {
            let path = free_path(&folder, &file);
            assert_eq!(name_of(&path), expected);
            write(&path, &file.content).unwrap();
        }
        assert!(write(&folder.join("missing").join("a.pdf"), b"%PDF-").is_err());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_problem_is_told_in_plain_words() {
        let denied = io::Error::from(io::ErrorKind::PermissionDenied);
        assert!(reason(&denied).contains("another one"));
        #[cfg(windows)]
        assert!(reason(&io::Error::from_raw_os_error(32)).contains("open in another program"));
    }
}
