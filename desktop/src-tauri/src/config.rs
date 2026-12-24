//! Connection values the owner can change in Settings, kept in a small JSON file in the
//! app's data folder. None of them is a secret. A missing value means "use the default".

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use serde::{Deserialize, Serialize};
use url::Url;

use crate::krossbooking::HotelId;
use crate::krossbooking_accounts::Account;

/// Default address of the update file. Public: it only points at signed installers.
pub const DEFAULT_UPDATE_URL: &str =
    "https://jnsmpeqskjrfjcexhmem.supabase.co/storage/v1/object/public/app-updates/latest.json";

/// Set by the release workflow from the SENTRY_DSN GitHub secret. Empty: no Sentry.
const BUILD_SENTRY_DSN: Option<&str> = option_env!("SENTRY_DSN");

/// The address of the first Krossbooking account, set when the app is built.
const BUILD_HOTEL_ID: Option<&str> = option_env!("KROSSBOOKING_HOTEL_ID");

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Connection {
    pub supabase_url: Option<String>,
    pub supabase_key: Option<String>,
    pub update_url: Option<String>,
    pub sentry_dsn: Option<String>,
    /// Version 1.0.1 had one account, and this was its address.
    #[serde(skip_serializing)]
    pub krossbooking_hotel: Option<String>,
    /// `None` until the accounts were saved once.
    pub krossbooking_accounts: Option<Vec<Account>>,
}

impl Connection {
    /// Trims every value, drops empty ones and checks the rest.
    pub fn checked(self) -> Result<Self, String> {
        let clean =
            |value: Option<String>| value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        let next = Self {
            supabase_url: clean(self.supabase_url),
            supabase_key: clean(self.supabase_key),
            update_url: clean(self.update_url),
            sentry_dsn: clean(self.sentry_dsn),
            krossbooking_hotel: clean(self.krossbooking_hotel),
            krossbooking_accounts: self
                .krossbooking_accounts
                .map(|accounts| accounts.into_iter().map(Account::checked).collect())
                .transpose()?,
        };
        if let Some(url) = &next.supabase_url {
            web_url(url).map_err(|e| format!("Supabase project URL: {e}"))?;
        }
        if let Some(url) = &next.update_url {
            web_url(url).map_err(|e| format!("Update URL: {e}"))?;
        }
        if let Some(dsn) = &next.sentry_dsn {
            if web_url(dsn).is_err() || dsn.parse::<sentry::types::Dsn>().is_err() {
                return Err("Sentry DSN: this is not a valid DSN.".into());
            }
        }
        Ok(next)
    }

    pub fn update_url(&self) -> &str {
        self.update_url.as_deref().unwrap_or(DEFAULT_UPDATE_URL)
    }

    pub fn sentry_dsn(&self) -> Option<&str> {
        self.sentry_dsn
            .as_deref()
            .or(BUILD_SENTRY_DSN)
            .filter(|dsn| !dsn.is_empty())
    }

    /// The saved accounts, or the single one of an older version.
    pub fn accounts(&self) -> Vec<Account> {
        if let Some(accounts) = &self.krossbooking_accounts {
            return accounts.clone();
        }
        self.krossbooking_hotel
            .as_deref()
            .or(BUILD_HOTEL_ID)
            .and_then(|hotel| HotelId::parse(hotel).ok())
            .map(|hotel| Account::first(&hotel))
            .into_iter()
            .collect()
    }
}

/// Every internet address must be https. Only test builds may also use a fake server on
/// this computer.
pub fn web_url(text: &str) -> Result<Url, String> {
    let url = Url::parse(text).map_err(|_| "this is not a valid address.".to_owned())?;
    let https = url.scheme() == "https" && url.host_str().is_some();
    let test_server = cfg!(any(test, feature = "e2e")) && url.host_str() == Some("127.0.0.1");
    if https || test_server {
        Ok(url)
    } else {
        Err("the address must start with https://".into())
    }
}

/// The connection file plus the copy in memory.
pub struct ConnectionStore {
    file: PathBuf,
    current: RwLock<Connection>,
    /// Why the file could not be used. The log starts later, because it needs the file.
    pub problem: Option<String>,
}

impl ConnectionStore {
    /// Reads the file. A missing or damaged file means defaults, never a crash.
    pub fn open(dir: &Path) -> Self {
        let file = dir.join("connection.json");
        let (current, problem) = match read_connection(&file) {
            Ok(saved) => (saved, None),
            Err(problem) => (Connection::default(), Some(problem)),
        };
        Self {
            file,
            current: RwLock::new(current),
            problem,
        }
    }

    pub fn get(&self) -> Connection {
        self.current
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn save(&self, next: Connection) -> Result<Connection, String> {
        let next = next.checked()?;
        let text = serde_json::to_string_pretty(&next).map_err(|e| e.to_string())?;
        write_file(&self.file, &text).inspect_err(|detail| {
            tracing::error!(tags.step = "settings", detail, "Settings file not saved");
        })?;
        *self.current.write().unwrap_or_else(|e| e.into_inner()) = next.clone();
        Ok(next)
    }
}

/// Before the first start there is no file yet, which is no problem.
fn read_connection(file: &Path) -> Result<Connection, String> {
    match std::fs::read_to_string(file) {
        Ok(text) => serde_json::from_str::<Connection>(&text)
            .map_err(|e| e.to_string())?
            .checked(),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Connection::default()),
        Err(error) => Err(error.to_string()),
    }
}

/// A random id for this installation, made once, to tell two computers apart.
pub fn device_id(dir: &Path) -> String {
    let file = dir.join("device-id");
    if let Ok(text) = std::fs::read_to_string(&file) {
        if let Ok(id) = uuid::Uuid::parse_str(text.trim()) {
            return id.to_string();
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    if let Err(error) = write_file(&file, &id) {
        tracing::warn!(%error, "could not save the device id");
    }
    id
}

/// Writes next to the file and renames, so a crash never leaves half a file.
fn write_file(file: &Path, text: &str) -> Result<(), String> {
    let explain = |e: std::io::Error| format!("Could not save the settings file: {e}");
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(explain)?;
    }
    let temp = file.with_extension("tmp");
    std::fs::write(&temp, text).map_err(explain)?;
    std::fs::rename(&temp, file).map_err(explain)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        std::env::temp_dir().join(format!("arkatasks-test-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn default_update_url_is_the_one_in_tauri_conf() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let endpoints = &conf["plugins"]["updater"]["endpoints"];
        assert_eq!(*endpoints, serde_json::json!([DEFAULT_UPDATE_URL]));
    }

    #[test]
    fn saves_and_reads_back_trimmed_values() {
        let dir = temp_dir();
        let store = ConnectionStore::open(&dir);
        assert_eq!(store.get(), Connection::default());
        assert_eq!(store.problem, None);
        store
            .save(Connection {
                supabase_url: Some(" https://project.example.com ".into()),
                supabase_key: Some("".into()),
                ..Default::default()
            })
            .unwrap();
        let again = ConnectionStore::open(&dir).get();
        assert_eq!(
            again.supabase_url.as_deref(),
            Some("https://project.example.com")
        );
        assert_eq!(again.supabase_key, None);
        assert_eq!(again.update_url(), DEFAULT_UPDATE_URL);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_addresses_that_are_not_https() {
        for bad in ["http://example.com", "ftp://example.com/x", "example.com"] {
            let error = Connection {
                update_url: Some(bad.into()),
                ..Default::default()
            }
            .checked()
            .unwrap_err();
            assert!(error.starts_with("Update URL:"), "{error}");
        }
    }

    #[test]
    fn refuses_a_broken_sentry_dsn_and_accepts_a_real_shape() {
        let with = |dsn: &str| Connection {
            sentry_dsn: Some(dsn.into()),
            ..Default::default()
        };
        assert!(with("not a dsn").checked().is_err());
        assert!(with("http://key@example.com/1").checked().is_err());
        assert!(with("https://key@o1.ingest.example.com/1")
            .checked()
            .is_ok());
    }

    #[test]
    fn the_single_account_of_an_older_version_becomes_the_first_one() {
        let dir = temp_dir();
        std::fs::create_dir_all(&dir).unwrap();
        let old = r#"{"krossbooking_hotel":"demo-hotel"}"#;
        std::fs::write(dir.join("connection.json"), old).unwrap();
        let store = ConnectionStore::open(&dir);
        let first = Account::first(&HotelId::parse("demo-hotel").unwrap());
        assert_eq!(store.get().accounts(), [first]);

        // Removed by the owner: it does not come back.
        let none = Connection {
            krossbooking_accounts: Some(vec![]),
            ..store.get()
        };
        store.save(none).unwrap();
        assert!(ConnectionStore::open(&dir).get().accounts().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_file_of_an_older_version_still_opens() {
        let dir = temp_dir();
        std::fs::create_dir_all(&dir).unwrap();
        // Version 1.0.3 also had the tick boxes of the cleaning page.
        let old =
            r#"{"supabase_url":"https://project.example.com","krossbooking_options":{"arr":true}}"#;
        std::fs::write(dir.join("connection.json"), old).unwrap();
        let saved = ConnectionStore::open(&dir).get();
        assert!(saved.supabase_url.is_some());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_file_means_defaults() {
        let dir = temp_dir();
        std::fs::create_dir_all(&dir).unwrap();
        for damaged in ["{ not json", r#"{"update_url":"ftp://example.com"}"#] {
            std::fs::write(dir.join("connection.json"), damaged).unwrap();
            let store = ConnectionStore::open(&dir);
            assert_eq!(store.get(), Connection::default());
            assert!(store.problem.is_some(), "the log can say so");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_device_id_stays_the_same() {
        let dir = temp_dir();
        let first = device_id(&dir);
        assert_eq!(first, device_id(&dir));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
