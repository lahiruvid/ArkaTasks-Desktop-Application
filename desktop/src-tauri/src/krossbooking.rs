//! What this app knows about Krossbooking: its address, the two requests and the errors. The
//! requests themselves are made by the Krossbooking window (`krossbooking_window.rs`), where
//! the owner is logged in. The answers are read by `krossbooking_day.rs`.
//!
//! The requests are the ones that Krossbooking's own cleaning page makes. This app never sees
//! the password or the cookies.

use std::fmt;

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

/// The list of every operator's rooms, with addresses and next check-ins. It ignores the tick
/// boxes of the cleaning page, so it also has rooms where guests only arrive.
pub fn list_path(day: Date) -> String {
    format!("/admin/pulizia/download-csv?{}", day_query(day).finish())
}

/// The cleaning page itself, which says where guests leave. `now`: milliseconds, as the page
/// sends them, so that no old copy answers.
pub fn page_path(day: Date, now: i128) -> String {
    let query = day_query(day)
        .append_pair("time", &now.to_string())
        .finish();
    format!("/admin/pulizia?{query}")
}

/// All rooms and all operators of one day, with the tick box "Departures" on.
fn day_query(day: Date) -> url::form_urlencoded::Serializer<'static, String> {
    let date = format!(
        "{:02}/{:02}/{:04}",
        day.day(),
        u8::from(day.month()),
        day.year()
    );
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    query.append_pair("data", &date).extend_pairs([
        ("cod_user", ""),
        ("arr", "0"),
        ("id_rooms", ""),
        ("dep", "1"),
        ("per", "0"),
        ("emp", "0"),
    ]);
    query
}

/// `2026-12-24`
pub fn iso_day(day: Date) -> String {
    format!(
        "{:04}-{:02}-{:02}",
        day.year(),
        u8::from(day.month()),
        day.day()
    )
}

/// A number of rooms, and how many guests leave them or arrive in them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Totals {
    pub rooms: usize,
    /// `None`: there is no such number.
    pub guests: Option<usize>,
}

/// Every message is shown to the owner as it is. No passwords, cookies or reply texts.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum KbError {
    #[error(
        "This is not a Krossbooking address. It looks like https://your-name.krossbooking.com."
    )]
    BadHotelId,
    #[error("Krossbooking login expired, log in again.")]
    LoginExpired,
    #[error("The Krossbooking window was closed before the cleaning list arrived.")]
    WindowClosed,
    #[error("The Krossbooking window could not be opened.")]
    WindowFailed,
    #[error("This Krossbooking account does not exist any more.")]
    NoAccount,
    #[error("A Krossbooking sync is already running.")]
    Busy,
    #[error("Krossbooking refused this computer. Log in again and check what its page says.")]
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
    #[error(
        "The cleaning list from Krossbooking is not valid: its columns are not the expected \
         ones. Nothing was changed."
    )]
    OtherColumns,
    /// The reason is for the log. The owner cannot do anything about it.
    #[error("ArkaTasks couldn't read Krossbooking's cleaning page.")]
    PageUnreadable(&'static str),
    /// It has no rooms and no date: most of all the login page.
    #[error("Krossbooking sent another page instead of the cleaning page.")]
    NotTheCleaningPage,
    /// A check-out can be missing, so none of them counts.
    #[error("Krossbooking's page says {on_page} check-outs, but ArkaTasks read {read}.")]
    DeparturesDiffer { on_page: usize, read: usize },
    /// `who`: the guests who leave or the ones who arrive.
    #[error("ArkaTasks read {read:?} guests who {who}, and Krossbooking's page says {on_page:?}.")]
    GuestsDiffer {
        who: &'static str,
        on_page: Option<usize>,
        read: Option<usize>,
    },
    /// Names of details, such as `check-out`.
    #[error("ArkaTasks did not find on Krossbooking's page: {0}.")]
    DetailsNotFound(String),
    /// Rooms where guests arrive. `None`: the page has no such number any more.
    #[error("ArkaTasks read {read} arrivals, and Krossbooking's page has another number.")]
    ArrivalsDiffer { on_page: Option<usize>, read: usize },
    #[error("Krossbooking has two rooms with the name {0}. Give one of them another name there.")]
    SameName(String),
}

impl KbError {
    /// The name of this type of error in the log and in Sentry. It is the same every time, so
    /// that all errors of one type are one issue.
    pub fn title(&self) -> &'static str {
        match self {
            Self::BadHotelId => "Krossbooking: address not valid",
            Self::LoginExpired => "Krossbooking: login expired",
            Self::WindowClosed => "Krossbooking: login window closed too early",
            Self::WindowFailed => "Krossbooking: login window did not open",
            Self::NoAccount => "Krossbooking: account does not exist",
            Self::Busy => "Krossbooking: a sync is already running",
            Self::Blocked => "Krossbooking: access refused",
            Self::Timeout => "Krossbooking: no answer in time",
            Self::Unreachable => "Krossbooking: no connection",
            Self::Server(_) => "Krossbooking: server error",
            Self::Unexpected(_) => "Krossbooking: unknown HTTP status",
            Self::BadList(_) => "Krossbooking: CSV not valid",
            Self::OtherColumns => "Krossbooking: CSV columns not valid",
            Self::PageUnreadable(_) => "Krossbooking: cleaning page not readable",
            Self::NotTheCleaningPage => "Krossbooking: another page instead of the cleanings",
            Self::DeparturesDiffer { .. } => "Krossbooking: departures of the cleaning page differ",
            Self::GuestsDiffer { .. } => "Krossbooking: guests of the cleaning page differ",
            Self::DetailsNotFound(_) => "Krossbooking: details of the cleaning page not found",
            Self::ArrivalsDiffer { .. } => "Krossbooking: arrivals of the cleaning page differ",
            Self::SameName(_) => "Krossbooking: two rooms with one name",
        }
    }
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
    fn a_day_is_written_as_the_app_needs_it() {
        let day = Date::from_calendar_date(2027, Month::January, 5).unwrap();
        assert_eq!(iso_day(day), "2027-01-05");
    }

    #[test]
    fn the_requests_are_the_ones_of_the_cleaning_page() {
        let day = Date::from_calendar_date(2026, Month::March, 5).unwrap();
        let query = "data=05%2F03%2F2026&cod_user=&arr=0&id_rooms=&dep=1&per=0&emp=0";
        assert_eq!(
            list_path(day),
            format!("/admin/pulizia/download-csv?{query}")
        );
        assert_eq!(
            page_path(day, 1_772_700_000_000),
            format!("/admin/pulizia?{query}&time=1772700000000")
        );
    }
}
