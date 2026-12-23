//! The owner's Krossbooking accounts: a name, an address and an own login session each.
//! Passwords are never here: the owner types them on Krossbooking's page.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::krossbooking::HotelId;

/// The account from the time there was only one. Its login is in the app's own browser
/// data, so it needs no new login.
pub const FIRST_ACCOUNT: &str = "first";
const LONGEST_NAME: usize = 60;
const MOST_ACCOUNTS: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    /// Also the name of a folder: letters, digits and dashes only.
    pub id: String,
    pub name: String,
    pub hotel_id: String,
}

impl Account {
    pub fn first(hotel_id: &HotelId) -> Self {
        Self {
            id: FIRST_ACCOUNT.into(),
            name: "Account 1".into(),
            hotel_id: hotel_id.to_string(),
        }
    }

    /// Trims the values and refuses wrong ones. `hotel_id` may be a whole address.
    pub fn checked(self) -> Result<Self, String> {
        let name = self.name.split_whitespace().collect::<Vec<_>>().join(" ");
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
        })
    }

    /// Where the window keeps the cookies of this account. `None`: with the app's own data.
    pub fn session_dir(&self, data_dir: &Path) -> Option<PathBuf> {
        (self.id != FIRST_ACCOUNT).then(|| data_dir.join("krossbooking").join(&self.id))
    }
}

/// Changes the account with this id, or adds a new one.
pub fn save(
    mut accounts: Vec<Account>,
    id: Option<String>,
    name: String,
    address: String,
) -> Result<Vec<Account>, String> {
    let is_new = id.is_none();
    let account = Account {
        id: id.unwrap_or_else(|| Uuid::new_v4().to_string()),
        name,
        hotel_id: address,
    }
    .checked()?;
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

    #[test]
    fn adds_and_changes_accounts() {
        let two = save(
            one(),
            None,
            "  City   centre ".into(),
            "https://demo-centre.krossbooking.com/admin".into(),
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
            "Old town".into(),
            "demo-hotel".into(),
        )
        .unwrap();
        assert_eq!(changed[0].name, "Old town");
        assert_eq!(changed.len(), 2);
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
                save(one(), id, name.into(), address.into()).is_err(),
                "{name} {address}"
            );
        }
    }

    #[test]
    fn every_account_has_its_own_session() {
        let two = save(one(), None, "Centre".into(), "demo-hotel".into()).unwrap();
        let data = Path::new("/data");
        assert_eq!(two[0].session_dir(data), None);
        let dir = two[1].session_dir(data).unwrap();
        assert_eq!(dir, data.join("krossbooking").join(&two[1].id));
    }
}
