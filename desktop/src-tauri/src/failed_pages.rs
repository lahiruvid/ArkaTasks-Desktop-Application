//! Keeps what Krossbooking sent when this app did not understand it. Next to an older page it
//! shows what Krossbooking has changed. The files can be about guests, so they stay on this
//! computer, and only the newest ones are kept.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use time::macros::format_description;
use time::OffsetDateTime;

use crate::krossbooking_day::Reply;

/// In the folder of the logs.
const FOLDER: &str = "failed-pages";
/// Two files for each of the last ten failed days.
const MAX_FILES: usize = 20;
const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// The folder with the texts of the last failed days.
pub struct FailedPages {
    folder: PathBuf,
}

impl FailedPages {
    pub fn new(log_dir: &Path) -> Self {
        Self {
            folder: log_dir.join(FOLDER),
        }
    }

    /// Saves both answers about a day. A problem here must not stop a sync.
    pub fn keep(&self, account_id: &str, reply: &Reply) {
        match self.save(account_id, reply) {
            Ok(()) => tracing::info!(day = reply.day, "the failed page is in the log folder"),
            Err(error) => tracing::warn!(%error, "could not keep the failed page"),
        }
        self.delete_old();
    }

    pub fn delete_old(&self) {
        // Without the folder there is nothing to delete.
        for file in self.files().unwrap_or_default() {
            if let Err(error) = fs::remove_file(&file) {
                tracing::warn!(%error, "could not delete an old failed page");
            }
        }
    }

    fn save(&self, account_id: &str, reply: &Reply) -> io::Result<()> {
        fs::create_dir_all(&self.folder)?;
        let now = OffsetDateTime::now_utc()
            .format(format_description!(
                "[year]-[month]-[day]_[hour]-[minute]-[second]-[subsecond digits:3]"
            ))
            .map_err(io::Error::other)?;
        // Both come from outside, and they become a part of a file name.
        let [account, day] = [account_id, &reply.day].map(|text| {
            let is_plain = |c: &char| c.is_ascii_alphanumeric() || *c == '-';
            text.chars().filter(is_plain).take(10).collect::<String>()
        });
        for (answer, ending) in [(&reply.page, "page.html"), (&reply.list, "list.csv")] {
            let name = format!("{now}_{account}_{day}_{ending}");
            fs::write(self.folder.join(name), &answer.text)?;
        }
        Ok(())
    }

    /// The files that are too old or too many. Their names start with the time.
    fn files(&self) -> io::Result<Vec<PathBuf>> {
        let mut files = fs::read_dir(&self.folder)?
            .filter_map(|entry| Some(entry.ok()?.path()))
            .filter(|path| path.is_file())
            .collect::<Vec<_>>();
        files.sort_unstable_by(|a, b| b.cmp(a));
        let is_old = |path: &PathBuf| {
            let saved = path.metadata().and_then(|file| file.modified());
            saved.is_ok_and(|saved| {
                SystemTime::now()
                    .duration_since(saved)
                    .is_ok_and(|age| age > MAX_AGE)
            })
        };
        Ok(files
            .into_iter()
            .enumerate()
            .filter(|(newer, path)| *newer >= MAX_FILES || is_old(path))
            .map(|(_, path)| path)
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::krossbooking_day::Answer;

    fn reply(day: &str, page: &str) -> Reply {
        let answer = |text: &str| Answer {
            status: 200,
            text: text.into(),
        };
        Reply {
            day: day.into(),
            list: answer("ID;Room"),
            page: answer(page),
        }
    }

    fn temp_dir() -> PathBuf {
        std::env::temp_dir().join(format!("arkatasks-pages-{}", uuid::Uuid::new_v4()))
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names = fs::read_dir(dir.join(FOLDER))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect::<Vec<_>>();
        names.sort();
        names
    }

    #[test]
    fn both_answers_are_kept_as_they_came() {
        let dir = temp_dir();
        let pages = FailedPages::new(&dir);
        pages.delete_old(); // nothing there yet
        pages.keep("first", &reply("2026-12-25", "<p>New</p>"));
        let names = names(&dir);
        let [list, page] = names.as_slice() else {
            panic!("{names:?}");
        };
        assert!(list.ends_with("_first_2026-12-25_list.csv"), "{list}");
        assert!(page.ends_with("_first_2026-12-25_page.html"), "{page}");
        let text = fs::read_to_string(dir.join(FOLDER).join(page)).unwrap();
        assert_eq!(text, "<p>New</p>");
    }

    #[test]
    fn a_name_cannot_leave_the_folder() {
        let dir = temp_dir();
        FailedPages::new(&dir).keep("..\\../a b", &reply("../../x", ""));
        let names = names(&dir);
        assert!(names[0].ends_with("_ab_x_list.csv"), "{names:?}");
    }

    #[test]
    fn only_the_newest_files_stay() {
        let dir = temp_dir();
        let pages = FailedPages::new(&dir);
        for n in 0..14 {
            pages.keep("first", &reply(&format!("day-{n:02}"), ""));
            std::thread::sleep(Duration::from_millis(3));
        }
        let left = names(&dir);
        assert_eq!(left.len(), MAX_FILES);
        assert!(left[0].contains("day-04"), "{left:?}");
        assert!(left[MAX_FILES - 1].contains("day-13"), "{left:?}");
    }

    #[test]
    fn a_file_of_last_month_goes() {
        let dir = temp_dir();
        let pages = FailedPages::new(&dir);
        pages.keep("first", &reply("2026-11-01", ""));
        let old = SystemTime::now() - MAX_AGE - Duration::from_secs(60);
        for name in names(&dir) {
            let file = fs::File::options()
                .write(true)
                .open(dir.join(FOLDER).join(name))
                .unwrap();
            file.set_modified(old).unwrap();
        }
        pages.keep("first", &reply("2026-12-25", ""));
        assert!(names(&dir).iter().all(|n| n.contains("2026-12-25")));
    }
}
