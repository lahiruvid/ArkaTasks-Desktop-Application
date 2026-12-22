//! Krossbooking passwords. They live only in Windows Credential Manager, on this computer.

use std::collections::HashMap;
use std::sync::Arc;

use keyring_core::{CredentialStore as SystemStore, Entry, Error};
use secrecy::{ExposeSecret, SecretString};
use uuid::Uuid;

/// The name shown in Windows Credential Manager.
const SERVICE: &str = "ArkaTasks Krossbooking";

pub trait CredentialStore: Send + Sync {
    fn save(&self, account_id: Uuid, password: &SecretString) -> Result<(), String>;
    /// `None` when no password is saved for this login on this computer.
    fn load(&self, account_id: Uuid) -> Result<Option<SecretString>, String>;
    /// Deleting a password that is not there is fine.
    fn delete(&self, account_id: Uuid) -> Result<(), String>;
}

/// The operating system's own password store.
pub struct SystemCredentialStore {
    store: Arc<SystemStore>,
}

impl SystemCredentialStore {
    pub fn new() -> Result<Self, String> {
        #[cfg(windows)]
        let store = windows_native_keyring_store::Store::new();
        #[cfg(target_os = "linux")]
        let store = linux_keyutils_keyring_store::Store::new();
        store.map(|store| Self { store }).map_err(explain)
    }

    fn entry(&self, account_id: Uuid) -> Result<Entry, String> {
        // "Local" keeps the password on this computer: Windows does not copy it to other
        // computers of the same work account.
        #[cfg(windows)]
        let modifiers = HashMap::from([("persistence", "Local")]);
        #[cfg(not(windows))]
        let modifiers: HashMap<&str, &str> = HashMap::new();
        self.store
            .build(SERVICE, &account_id.to_string(), Some(&modifiers))
            .map_err(explain)
    }
}

impl CredentialStore for SystemCredentialStore {
    fn save(&self, account_id: Uuid, password: &SecretString) -> Result<(), String> {
        self.entry(account_id)?
            .set_password(password.expose_secret())
            .map_err(explain)
    }

    fn load(&self, account_id: Uuid) -> Result<Option<SecretString>, String> {
        match self.entry(account_id)?.get_password() {
            Ok(password) => Ok(Some(password.into())),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(explain(error)),
        }
    }

    fn delete(&self, account_id: Uuid) -> Result<(), String> {
        match self.entry(account_id)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(explain(error)),
        }
    }
}

/// Used when the system store cannot be opened: the app still starts and says why.
pub struct UnavailableCredentialStore(pub String);

impl CredentialStore for UnavailableCredentialStore {
    fn save(&self, _: Uuid, _: &SecretString) -> Result<(), String> {
        Err(self.0.clone())
    }
    fn load(&self, _: Uuid) -> Result<Option<SecretString>, String> {
        Err(self.0.clone())
    }
    fn delete(&self, _: Uuid) -> Result<(), String> {
        Err(self.0.clone())
    }
}

/// Never includes the stored bytes: some store errors carry them.
fn explain(error: Error) -> String {
    let reason = match error {
        Error::NoStorageAccess(_) => "it is locked or not available",
        Error::TooLong(..) => "the password is too long",
        _ => "it answered with an error",
    };
    format!("Could not use Windows Credential Manager: {reason}.")
}

#[cfg(test)]
pub mod fake {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    pub struct MemoryCredentialStore(Mutex<HashMap<Uuid, String>>);

    impl CredentialStore for MemoryCredentialStore {
        fn save(&self, account_id: Uuid, password: &SecretString) -> Result<(), String> {
            let password = password.expose_secret().to_owned();
            self.0.lock().unwrap().insert(account_id, password);
            Ok(())
        }
        fn load(&self, account_id: Uuid) -> Result<Option<SecretString>, String> {
            Ok(self
                .0
                .lock()
                .unwrap()
                .get(&account_id)
                .cloned()
                .map(Into::into))
        }
        fn delete(&self, account_id: Uuid) -> Result<(), String> {
            self.0.lock().unwrap().remove(&account_id);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs against the real store: Credential Manager on Windows, the kernel keyring on Linux.
    #[test]
    fn saves_loads_replaces_and_deletes_a_password() {
        let store = match SystemCredentialStore::new() {
            Ok(store) => store,
            Err(reason) => panic!("{reason}"),
        };
        let account = Uuid::new_v4();
        assert!(store.load(account).unwrap().is_none());
        store.save(account, &"first".into()).unwrap();
        store.save(account, &"sécond £".into()).unwrap();
        let loaded = store.load(account).unwrap().unwrap();
        assert_eq!(loaded.expose_secret(), "sécond £");
        store.delete(account).unwrap();
        store.delete(account).unwrap();
        assert!(store.load(account).unwrap().is_none());
    }

    #[test]
    fn a_password_is_not_printed() {
        let password: SecretString = "do-not-print".to_owned().into();
        assert!(!format!("{password:?}").contains("do-not-print"));
    }
}
