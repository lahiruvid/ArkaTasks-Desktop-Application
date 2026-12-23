//! What this app knows about Krossbooking: its address, the cleaning list request and the
//! errors. The request itself is made by the Krossbooking window (`krossbooking_window.rs`),
//! where the owner is logged in, and the answer is read by `krossbooking_csv.rs`.
//!
//! The request is the one behind the "CSV" button of Krossbooking's cleaning page. This app
//! never sees the password or the cookies.

use std::fmt;

use serde::{Deserialize, Serialize};
use time::Date;
use url::Url;

/// The first part of a Krossbooking address. It decides which website may answer, so
/// nothing but letters, digits and dashes gets through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HotelId(String);

impl HotelId {
    /// Takes the ID alone or a whole Krossbooking address.
    pub fn parse(text: &str) -> Result<Self, KbError> {
        let text = text.trim().to_ascii_lowercase();
        let host = text.strip_prefix("https://").unwrap_or(&text);
        let host = host.split('/').next().unwrap_or_default();
        let id = host.strip_suffix(".krossbooking.com").unwrap_or(host);
        let ok = (1..=63).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !id.starts_with('-')
            && !id.ends_with('-');
        if ok {
            Ok(Self(id.to_owned()))
        } else {
            Err(KbError::BadHotelId)
        }
    }

    pub fn address(&self) -> Result<Url, KbError> {
        Url::parse(&format!("https://{self}.krossbooking.com/")).map_err(|_| KbError::BadHotelId)
    }
}

impl fmt::Display for HotelId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// The tick boxes of Krossbooking's cleaning page, under the names it uses in the request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ListOptions {
    pub arr: bool,
    pub dep: bool,
    pub per: bool,
    pub emp: bool,
}

impl Default for ListOptions {
    fn default() -> Self {
        Self {
            arr: true,
            dep: false,
            per: false,
            emp: false,
        }
    }
}

/// Path and query of the cleaning list of one day. The two filters stay empty: all rooms,
/// all users.
pub fn list_path(day: Date, options: ListOptions) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair(
            "data",
            &format!(
                "{:02}/{:02}/{:04}",
                day.day(),
                u8::from(day.month()),
                day.year()
            ),
        )
        .append_pair("cod_user", "")
        .append_pair("arr", flag(options.arr))
        .append_pair("id_rooms", "")
        .append_pair("dep", flag(options.dep))
        .append_pair("per", flag(options.per))
        .append_pair("emp", flag(options.emp))
        .finish();
    format!("/admin/pulizia/download-csv?{query}")
}

fn flag(on: bool) -> &'static str {
    if on {
        "1"
    } else {
        "0"
    }
}

/// Every message is shown to the owner as it is. No passwords, cookies or reply texts.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum KbError {
    #[error(
        "This is not a Krossbooking address. It looks like https://your-name.krossbooking.com."
    )]
    BadHotelId,
    #[error("Krossbooking login expired, connect again.")]
    LoginExpired,
    #[error("The Krossbooking window was closed before the cleaning list arrived.")]
    WindowClosed,
    #[error("The Krossbooking window could not be opened.")]
    WindowFailed,
    #[error("This Krossbooking account does not exist any more.")]
    NoAccount,
    #[error("A Krossbooking sync is already running.")]
    Busy,
    #[error("Krossbooking refused this computer. Connect again and check what its page says.")]
    Blocked,
    #[error("Krossbooking did not answer in time. Try again later.")]
    Timeout,
    #[error("Could not reach Krossbooking. Check your internet connection.")]
    Unreachable,
    #[error("Krossbooking has a problem right now (HTTP {0}). Try again later.")]
    Server(u16),
    #[error("Krossbooking answered in a way this app does not know (HTTP {0}).")]
    Unexpected(u16),
    #[error("The cleaning list from Krossbooking is not valid: {0}. Nothing was changed.")]
    BadList(&'static str),
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::Month;

    #[test]
    fn a_hotel_id_can_only_be_a_krossbooking_subdomain() {
        for good in [
            " Demo-Hotel ",
            "https://demo-hotel.krossbooking.com",
            "demo-hotel.krossbooking.com/admin/pulizia",
        ] {
            let address = HotelId::parse(good).unwrap().address().unwrap();
            assert_eq!(address.as_str(), "https://demo-hotel.krossbooking.com/");
        }
        for bad in [
            "",
            "a.b",
            "https://evil.example.com/",
            "http://demo-hotel.krossbooking.com",
            "https://demo-hotel.krossbooking.com.example.com",
            "https://demo@evil",
            "-a",
            "a-",
            "a b",
            "é",
        ] {
            assert_eq!(HotelId::parse(bad), Err(KbError::BadHotelId), "{bad}");
        }
    }

    #[test]
    fn the_request_is_the_one_of_the_cleaning_page() {
        let day = Date::from_calendar_date(2026, Month::March, 5).unwrap();
        assert_eq!(
            list_path(day, ListOptions::default()),
            "/admin/pulizia/download-csv?data=05%2F03%2F2026&cod_user=&arr=1&id_rooms=&dep=0&per=0&emp=0"
        );
        let all = ListOptions {
            arr: false,
            dep: true,
            per: true,
            emp: true,
        };
        assert!(list_path(day, all).ends_with("&arr=0&id_rooms=&dep=1&per=1&emp=1"));
    }
}
