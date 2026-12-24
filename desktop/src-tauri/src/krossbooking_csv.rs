//! Reads Krossbooking's cleaning list. The text comes from a website, so every column is
//! checked: a wrong header refuses the whole list, a wrong row is left out and counted.

use serde::Serialize;
use time::format_description::BorrowedFormatItem;
use time::macros::format_description;
use time::{Date, Time};

use crate::krossbooking::KbError;
use crate::krossbooking_beds::{read_beds, Beds};

/// About ten times a list of 100 rooms with long notes.
pub const MAX_BYTES: usize = 1_000_000;
const MAX_ROWS: usize = 2_000;

const COLUMNS: usize = 9;

/// The titles in the languages that Krossbooking was seen with. It writes them in the language
/// that was chosen in its window. Other titles or another order refuse the whole list, because
/// then nobody knows what a column means.
const HEADERS: [[&str; COLUMNS]; 2] = [
    // English
    [
        "ID",
        "Check-out time",
        "Room",
        "Address",
        "Next check-in",
        "Guests next check-in",
        "Beds type",
        "Notes",
        "Operator",
    ],
    // Italian
    [
        "ID",
        "Ora Checkout",
        "Camera",
        "Indirizzo",
        "Prossimo Checkin",
        "Ospiti Pros. IN",
        "Tipologia Letti",
        "Note",
        "Operatore",
    ],
];

const DATE: &[BorrowedFormatItem<'_>] = format_description!("[year]-[month]-[day]");
const MINUTES: &[BorrowedFormatItem<'_>] = format_description!("[hour]:[minute]");
const SECONDS: &[BorrowedFormatItem<'_>] = format_description!("[hour]:[minute]:[second]");

/// One room of the list. The operator is checked but not passed on: the account belongs to one
/// owner, so also a room without an operator is his.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct CleaningRow {
    pub id: String,
    pub name: String,
    pub address: String,
    /// As Krossbooking writes it. Often empty.
    pub check_out: String,
    pub check_in: Option<CheckIn>,
    pub guests: Option<u8>,
    pub beds_type: String,
    /// The beds in `beds_type`, when that text is clear.
    pub beds: Option<Beds>,
    pub notes: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CheckIn {
    /// yyyy-MM-dd
    pub date: String,
    /// HH:mm, when the list has a time.
    pub time: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CleaningList {
    pub rows: Vec<CleaningRow>,
    /// Rows left out because a column was not valid.
    pub skipped: usize,
}

pub fn read_list(text: &str) -> Result<CleaningList, KbError> {
    if text.len() > MAX_BYTES {
        return Err(KbError::BadList("it is too big"));
    }
    let text = without_mark(text);
    // Without a login Krossbooking answers with its login page.
    if text.starts_with('<') {
        return Err(KbError::LoginExpired);
    }
    if text.is_empty() {
        return Err(KbError::BadList("it is empty"));
    }

    let mut reader = csv::ReaderBuilder::new()
        .delimiter(b';')
        .trim(csv::Trim::All)
        .flexible(true)
        .from_reader(text.as_bytes());
    let header = reader
        .headers()
        .map_err(|_| KbError::BadList("it cannot be read"))?;
    if !HEADERS.iter().any(|titles| header.iter().eq(*titles)) {
        return Err(KbError::OtherColumns);
    }

    let mut list = CleaningList::default();
    for (index, record) in reader.records().enumerate() {
        if index >= MAX_ROWS {
            return Err(KbError::BadList("it has too many rows"));
        }
        match record.ok().as_ref().and_then(read_row) {
            Some(row) => list.rows.push(row),
            None => list.skipped += 1,
        }
    }
    if list.rows.is_empty() && list.skipped > 0 {
        return Err(KbError::BadList("none of its rows can be read"));
    }
    Ok(list)
}

/// Files of Windows programs can start with an invisible mark.
fn without_mark(text: &str) -> &str {
    text.trim_start_matches('\u{feff}').trim_start()
}

/// The first row, to see in the log which titles Krossbooking sends. A row of data can be about
/// guests, so when it does not look like titles only its size is told.
pub fn header_row(text: &str) -> String {
    let row = without_mark(text).lines().next().unwrap_or_default().trim();
    let titles = row.split(';').collect::<Vec<_>>();
    let is_title =
        |title: &&str| title.chars().count() <= 40 && !title.chars().any(|c| c.is_ascii_digit());
    if titles.len() <= 3 * COLUMNS && titles.iter().all(is_title) {
        row.to_owned()
    } else {
        format!("{} columns without titles", titles.len())
    }
}

/// `None` when any column is not valid.
fn read_row(record: &csv::StringRecord) -> Option<CleaningRow> {
    if record.len() != COLUMNS {
        return None;
    }
    let id = record.get(0)?;
    if !(1..=20).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let name = plain_text(record.get(2)?, 200)?;
    if name.is_empty() {
        return None;
    }
    plain_text(record.get(8)?, 200)?;
    let beds_type = plain_text(record.get(6)?, 200)?;
    let beds = read_beds(&beds_type);
    if beds.is_none() && !beds_type.is_empty() {
        // For a later version to learn from. The column describes beds, not guests.
        tracing::info!(beds_type, "unknown beds type");
    }
    Some(CleaningRow {
        id: id.to_owned(),
        name,
        address: plain_text(record.get(3)?, 300)?,
        check_out: plain_text(record.get(1)?, 40)?,
        check_in: optional(record.get(4)?, read_check_in)?,
        guests: optional(record.get(5)?, |text| {
            text.parse().ok().filter(|n| *n <= 99)
        })?,
        beds_type,
        beds,
        notes: plain_text(record.get(7)?, 2_000)?,
    })
}

/// Empty is fine, a wrong value is not.
fn optional<T>(text: &str, read: impl Fn(&str) -> Option<T>) -> Option<Option<T>> {
    if text.is_empty() {
        Some(None)
    } else {
        read(text).map(Some)
    }
}

/// `2026-12-22 17:00` or `2026-12-25`.
fn read_check_in(text: &str) -> Option<CheckIn> {
    let (date, time) = match text.split_once(' ') {
        Some((date, time)) => (date, Some(time.trim())),
        None => (text, None),
    };
    let time = match time {
        Some(time) => {
            let time = Time::parse(time, MINUTES)
                .or_else(|_| Time::parse(time, SECONDS))
                .ok()?;
            Some(time.format(MINUTES).ok()?)
        }
        None => None,
    };
    Some(CheckIn {
        date: Date::parse(date, DATE).ok()?.format(DATE).ok()?,
        time,
    })
}

/// One line without control characters, not longer than `max` characters.
pub fn plain_text(text: &str, max: usize) -> Option<String> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let ok = text.chars().count() <= max && !text.chars().any(char::is_control);
    ok.then_some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A real list of 24/12/2026 from a window in Italian, with invented names.
    const ITALIAN: &str = include_str!("../fixtures/cleaning-list-2026-12-24-it.csv");
    const TITLES: &str = "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator";

    fn list(rows: &str) -> CleaningList {
        read_list(&format!("{TITLES}\n{rows}")).unwrap()
    }

    fn check_in(date: &str, time: Option<&str>) -> Option<CheckIn> {
        Some(CheckIn {
            date: date.into(),
            time: time.map(Into::into),
        })
    }

    #[test]
    fn reads_a_date_with_time_and_a_date_only() {
        let list = list(
            "101;;Suite Uno;Via Esempio 1;2026-12-22 17:00;5;;; Anna\n\
             102;;Suite Due;via esempio 23;2026-12-25;4;;; Anna\n",
        );
        assert_eq!(list.skipped, 0);
        assert_eq!(
            list.rows[0],
            CleaningRow {
                id: "101".into(),
                name: "Suite Uno".into(),
                address: "Via Esempio 1".into(),
                check_out: String::new(),
                check_in: check_in("2026-12-22", Some("17:00")),
                guests: Some(5),
                beds_type: String::new(),
                beds: None,
                notes: String::new(),
            }
        );
        assert_eq!(list.rows[1].check_in, check_in("2026-12-25", None));
    }

    #[test]
    fn empty_columns_stay_empty() {
        let row = &list("101;;Suite Uno;;;;;;").rows[0];
        assert_eq!((&row.check_in, row.guests), (&None, None));
        assert_eq!(row.address, "");
    }

    #[test]
    fn extra_spaces_go_away() {
        let list = list(
            " 101 ; 10:00 ;  Suite   Uno ; Via Esempio 1 ; 2026-12-22  17:00:00 ; 2 ; 1 double ; Late  key ; Anna \r\n\r\n",
        );
        let row = &list.rows[0];
        assert_eq!((row.id.as_str(), row.name.as_str()), ("101", "Suite Uno"));
        assert_eq!(row.check_out, "10:00");
        assert_eq!(row.check_in, check_in("2026-12-22", Some("17:00")));
        assert_eq!(
            (row.beds_type.as_str(), row.notes.as_str()),
            ("1 double", "Late key")
        );
        assert_eq!(
            row.beds,
            Some(Beds {
                single: 0,
                double: 1
            })
        );
    }

    #[test]
    fn quoted_notes_may_hold_a_semicolon_and_a_new_line() {
        let list = list("101;;Suite Uno;;2026-12-22;2;;\"one; two\nthree\";Anna");
        assert_eq!(list.rows[0].notes, "one; two three");
    }

    #[test]
    fn a_day_without_cleaning_is_an_empty_list() {
        assert_eq!(read_list(TITLES), Ok(CleaningList::default()));
        // Excel's invisible first character.
        assert_eq!(
            read_list(&format!("\u{feff}{TITLES}\r\n")),
            Ok(CleaningList::default())
        );
    }

    #[test]
    fn reads_the_real_italian_list() {
        let list = read_list(ITALIAN).unwrap();
        assert_eq!(list.skipped, 0);
        let rows = list
            .rows
            .iter()
            .map(|row| (row.name.as_str(), row.check_in.clone(), row.guests))
            .collect::<Vec<_>>();
        assert_eq!(
            rows,
            [
                ("Casa Canova", check_in("2026-12-27", None), Some(5)),
                (
                    "Casa Limone",
                    check_in("2026-12-24", Some("16:30")),
                    Some(4)
                ),
                (
                    "Camera Blu 5A",
                    check_in("2026-12-24", Some("15:00")),
                    Some(1)
                ),
                ("Camera Tripla 1A", check_in("2026-12-27", None), Some(3)),
            ]
        );
        assert_eq!(list.rows[2].address, "Via Prova, 1/4");
    }

    #[test]
    fn any_other_header_is_refused_and_told() {
        let swapped = "ID;Room;Check-out time;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator";
        for header in [
            &TITLES.replace("Room", "Zimmer"),
            &TITLES.replace(";Operator", ""),
            &format!("{TITLES};Extra"),
            &TITLES.replace("Room", "Camera"), // half English, half Italian
            swapped,
            "Session has ended",
        ] {
            let text = format!("{header}\r\n101;;;");
            assert_eq!(read_list(&text), Err(KbError::OtherColumns));
            assert_eq!(header_row(&text), *header);
        }
        assert_eq!(header_row(&format!("\u{feff}{TITLES}\n101;;;")), TITLES);
    }

    #[test]
    fn a_first_row_with_data_is_never_told() {
        let row = "101;;Suite Uno;Via Esempio 1;2026-12-22;2;;Call Mario Rossi;Anna";
        for (text, size) in [(row, 9), (&"Mario".repeat(20), 1), (&";".repeat(40), 41)] {
            assert_eq!(read_list(text), Err(KbError::OtherColumns));
            assert_eq!(header_row(text), format!("{size} columns without titles"));
        }
    }

    #[test]
    fn an_empty_answer_is_not_a_day_without_cleaning() {
        for text in ["", " \r\n", "\u{feff}"] {
            assert_eq!(read_list(text), Err(KbError::BadList("it is empty")));
        }
    }

    #[test]
    fn the_login_page_means_connect_again() {
        for page in [
            "<!DOCTYPE html><html><body>Login</body></html>",
            "\n  <html lang=\"it\">",
        ] {
            assert_eq!(read_list(page), Err(KbError::LoginExpired));
        }
        assert_eq!(
            KbError::LoginExpired.to_string(),
            "Krossbooking login expired, log in again."
        );
    }

    #[test]
    fn a_wrong_row_is_left_out_and_counted() {
        let good = "101;;Suite Uno;;2026-12-22;2;;;";
        let long = "x".repeat(201);
        for bad in [
            "abc;;Suite;;2026-12-22;2;;;",
            ";;Suite;;2026-12-22;2;;;",
            "102;;;;2026-12-22;2;;;",
            "102;;Suite;;22/12/2026;2;;;",
            "102;;Suite;;2026-02-30;2;;;",
            "102;;Suite;;2026-12-22 25:00;2;;;",
            "102;;Suite;;2026-12-22;many;;;",
            "102;;Suite;;2026-12-22;-1;;;",
            "102;;Suite;;2026-12-22;100;;;",
            "102;;Suite;;2026-12-22",
            "102;;Suite;;2026-12-22;2;;;;extra",
            "102;;Sui\u{0}te;;2026-12-22;2;;;",
            &format!("102;;{long};;2026-12-22;2;;;"),
        ] {
            let list = list(&format!("{good}\n{bad}"));
            assert_eq!((list.rows.len(), list.skipped), (1, 1), "{bad}");
        }
        let error = read_list(&format!("{TITLES}\nabc;;;;;;;;")).unwrap_err();
        assert!(matches!(error, KbError::BadList(_)));
    }

    #[test]
    fn a_list_that_is_too_big_is_refused() {
        let error = read_list(&"x".repeat(MAX_BYTES + 1)).unwrap_err();
        assert_eq!(error, KbError::BadList("it is too big"));
        let rows = "101;;Suite Uno;;;;;;\n".repeat(MAX_ROWS + 1);
        let error = read_list(&format!("{TITLES}\n{rows}")).unwrap_err();
        assert_eq!(error, KbError::BadList("it has too many rows"));
    }
}
