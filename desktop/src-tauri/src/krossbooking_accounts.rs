//! The owner's Krossbooking accounts: a name, an address and an own login session each.
//! Passwords are never here: the owner types them on Krossbooking's page.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::krossbooking::HotelId;

/// The account from the time there was only one. Its login is in the app's own browser
/// data, so it needs no new login.
pub const FIRST_ACCOUNT: &str = "first";
/// Folder with one folder of cookies for each account.
const SESSIONS: &str = "krossbooking";
const LONGEST_NAME: usize = 60;
const MOST_ACCOUNTS: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    /// Also the name of a folder: letters, digits and dashes only.
    pub id: String,
    pub name: String,
    pub hotel_id: String,
    /// The owner's name in Krossbooking's list of operators. Empty: from a version before
    /// 1.0.4, and nothing is synced until the owner has written it.
    #[serde(default)]
    pub operator: String,
}

/// What the owner writes about an account.
#[derive(Debug, Deserialize)]
pub struct AccountForm {
    pub name: String,
    /// May be a whole address.
    pub address: String,
    pub operator: String,
}

impl Account {
    pub fn first(hotel_id: &HotelId) -> Self {
        Self {
            id: FIRST_ACCOUNT.into(),
            name: "Account 1".into(),
            hotel_id: hotel_id.to_string(),
            operator: String::new(),
        }
    }

    /// Trims the values and refuses wrong ones. `hotel_id` may be a whole address.
    pub fn checked(self) -> Result<Self, String> {
        let one_line = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
        let name = one_line(&self.name);
        let operator = one_line(&self.operator);
        if operator.chars().count() > LONGEST_NAME {
            return Err("The operator's name is too long.".into());
        }
        if name.is_empty() || name.chars().count() > LONGEST_NAME {
            return Err("Give the account a short name.".into());
        }
        let safe_id = (1..=36).contains(&self.id.len())
            && self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-');
        if !safe_id {
            return Err("This Krossbooking account is not valid.".into());
        }
        Ok(Self {
            id: self.id,
            name,
            hotel_id: HotelId::parse(&self.hotel_id)
                .map_err(|e| e.to_string())?
                .to_string(),
            operator,
        })
    }

    /// Where the window keeps the cookies of this account. `None`: with the app's own data.
    pub fn session_dir(&self, data_dir: &Path) -> Option<PathBuf> {
        (self.id != FIRST_ACCOUNT).then(|| data_dir.join(SESSIONS).join(&self.id))
    }
}

/// Deletes the logins of accounts that are gone. Windows can still hold the files right
/// after the window has closed, so the app also does this at every start.
pub fn delete_old_sessions(data_dir: &Path, accounts: &[Account]) {
    let Ok(folders) = std::fs::read_dir(data_dir.join(SESSIONS)) else {
        return; // There has never been a second account.
    };
    for folder in folders.flatten() {
        let name = folder.file_name();
        if accounts
            .iter()
            .any(|a| name.to_str() == Some(a.id.as_str()))
        {
            continue;
        }
        if let Err(error) = std::fs::remove_dir_all(folder.path()) {
            tracing::warn!(%error, "could not delete the login of a removed account yet");
        }
    }
}

/// Changes the account with this id, or adds a new one.
pub fn save(
    mut accounts: Vec<Account>,
    id: Option<String>,
    form: AccountForm,
) -> Result<Vec<Account>, String> {
    let is_new = id.is_none();
    let account = Account {
        id: id.unwrap_or_else(|| Uuid::new_v4().to_string()),
        name: form.name,
        hotel_id: form.address,
        operator: form.operator,
    }
    .checked()?;
    if account.operator.is_empty() {
        return Err("Write the name of the operator.".into());
    }
    let same_name = |a: &Account| a.name.to_lowercase() == account.name.to_lowercase();
    if accounts.iter().any(|a| a.id != account.id && same_name(a)) {
        return Err("Another account already has this name.".into());
    }
    if is_new {
        if accounts.len() >= MOST_ACCOUNTS {
            return Err("There are too many accounts.".into());
        }
        accounts.push(account);
    } else {
        let saved = accounts
            .iter_mut()
            .find(|a| a.id == account.id)
            .ok_or("This account does not exist any more.")?;
        *saved = account;
    }
    Ok(accounts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one() -> Vec<Account> {
        vec![Account::first(&HotelId::parse("demo-hotel").unwrap())]
    }

    fn form(name: &str, address: &str) -> AccountForm {
        AccountForm {
            name: name.into(),
            address: address.into(),
            operator: " Operator  One ".into(),
        }
    }

    #[test]
    fn adds_and_changes_accounts() {
        let two = save(
            one(),
            None,
            form(
                "  City   centre ",
                "https://demo-centre.krossbooking.com/admin",
            ),
        )
        .unwrap();
        assert_eq!(two.len(), 2);
        assert_eq!(
            (two[1].name.as_str(), two[1].hotel_id.as_str()),
            ("City centre", "demo-centre")
        );
        let changed = save(
            two,
            Some(FIRST_ACCOUNT.into()),
            form("Old town", "demo-hotel"),
        )
        .unwrap();
        assert_eq!(changed[0].name, "Old town");
        assert_eq!(changed.len(), 2);
        assert_eq!(changed[0].operator, "Operator One");
    }

    #[test]
    fn an_account_needs_its_operator() {
        let form = AccountForm {
            operator: "  ".into(),
            ..form("Centre", "demo-hotel")
        };
        let error = save(one(), None, form).unwrap_err();
        assert!(error.contains("operator"), "{error}");
    }

    #[test]
    fn an_account_of_an_older_version_has_no_operator_yet() {
        let old = r#"{"id":"first","name":"Account 1","hotel_id":"demo-hotel"}"#;
        let account: Account = serde_json::from_str(old).unwrap();
        assert_eq!([account.checked().unwrap()], one()[..]);
    }

    #[test]
    fn refuses_wrong_values() {
        for (id, name, address) in [
            (None, "", "demo-hotel"),
            (None, "account 1", "demo-hotel"),
            (None, "Centre", "https://example.com"),
            (Some("unknown"), "Centre", "demo-hotel"),
            (Some("../../secret"), "Centre", "demo-hotel"),
        ] {
            let id = id.map(str::to_owned);
            assert!(
                save(one(), id, form(name, address)).is_err(),
                "{name} {address}"
            );
        }
    }

    #[test]
    fn deletes_only_the_logins_of_removed_accounts() {
        let data = std::env::temp_dir().join(format!("arkatasks-sessions-{}", Uuid::new_v4()));
        delete_old_sessions(&data, &one()); // no folder yet
        let two = save(one(), None, form("Centre", "demo-hotel")).unwrap();
        let dir = two[1].session_dir(&data).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        delete_old_sessions(&data, &two);
        assert!(dir.exists());
        delete_old_sessions(&data, &one());
        assert!(!dir.exists());
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn every_account_has_its_own_session() {
        let two = save(one(), None, form("Centre", "demo-hotel")).unwrap();
        let data = Path::new("/data");
        assert_eq!(two[0].session_dir(data), None);
        let dir = two[1].session_dir(data).unwrap();
        assert_eq!(dir, data.join("krossbooking").join(&two[1].id));
    }
}
