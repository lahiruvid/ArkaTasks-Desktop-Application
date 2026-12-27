//! The cleanings of one day, from Krossbooking's two sources. The cleaning page decides: every
//! room that guests leave on that day is a cleaning. The list (CSV) only adds what the page does
//! not have, such as the address and the next check-in.
//!
//! Operators do not count. The account holds one owner's work, so also a room without an
//! operator is his.

use serde::Serialize;
use time::Date;

use crate::krossbooking::{iso_day, KbError};
use crate::krossbooking_csv::{CheckIn, CleaningList, CleaningRow};
use crate::krossbooking_page::{Arrival, CleaningPage, Room, Shown};

/// Something that is on Krossbooking's page and that this app did not find there. The cleaning is
/// right all the same.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Detail {
    GuestsLeaving,
    CheckOut,
    CheckIn,
    GuestsArriving,
}

impl Detail {
    /// The same name as in the web view.
    pub fn name(self) -> &'static str {
        match self {
            Self::GuestsLeaving => "guests-leaving",
            Self::CheckOut => "check-out",
            Self::CheckIn => "check-in",
            Self::GuestsArriving => "guests-arriving",
        }
    }
}

/// One room to clean.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Departure {
    /// Empty, but for the name and the next guests, when the list does not have this room.
    #[serde(flatten)]
    pub row: CleaningRow,
    /// Krossbooking's own number of the room. It never changes.
    pub room_id: String,
    pub guests_leaving: Option<u8>,
    /// The next guests arrive on the same day.
    pub same_day: bool,
    /// The list has this room too.
    pub is_listed: bool,
    /// False when neither source says who comes next. That is not the same as "nobody".
    pub next_known: bool,
    /// Neither the page nor the list gave these, although the page has them.
    pub unread: Vec<Detail>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Departures {
    pub rows: Vec<Departure>,
    /// Rows of the list that could not be read.
    pub skipped: usize,
    /// Rooms that are in the list and not on the page.
    pub not_found: Vec<String>,
}

pub fn departures(
    list: &CleaningList,
    page: &CleaningPage,
    day: Date,
) -> Result<Departures, KbError> {
    let is_on_page = |row: &&CleaningRow| page.rooms.iter().any(|room| same(&room.name, &row.name));
    Ok(Departures {
        rows: page
            .departures()
            .map(|room| departure(room, list, page, day))
            .collect::<Result<_, _>>()?,
        skipped: list.skipped,
        not_found: list
            .rows
            .iter()
            .filter(|row| !is_on_page(row))
            .map(|row| row.name.clone())
            .collect(),
    })
}

/// Compares names as a person does: capital letters and extra spaces do not count.
fn same(a: &str, b: &str) -> bool {
    let plain = |text: &str| {
        let words = text.split_whitespace().collect::<Vec<_>>();
        words.join(" ").to_lowercase()
    };
    plain(a) == plain(b)
}

fn departure(
    room: &Room,
    list: &CleaningList,
    page: &CleaningPage,
    day: Date,
) -> Result<Departure, KbError> {
    // The name is all that the two sources have in common, so it must be on the page once.
    let same_name = page.rooms.iter().filter(|r| same(&r.name, &room.name));
    if same_name.count() > 1 {
        return Err(KbError::SameName(room.name.clone()));
    }
    let listed = list.rows.iter().find(|row| same(&row.name, &room.name));
    let next = next_guests(room, listed, day);
    let row = listed.cloned().unwrap_or_default();
    let check_out = room.check_out.time().unwrap_or(&row.check_out).to_owned();
    Ok(Departure {
        unread: unread(room, &check_out, next.as_ref()),
        room_id: room.id.clone(),
        guests_leaving: room.guests_leaving,
        same_day: room.arrival.is_some(),
        is_listed: listed.is_some(),
        next_known: next.is_some(),
        row: CleaningRow {
            name: room.name.clone(),
            check_out,
            check_in: next.as_ref().and_then(|next| next.check_in.clone()),
            guests: next.as_ref().and_then(|next| next.guests),
            ..row
        },
    })
}

/// What the owner misses in this cleaning because the page has changed.
fn unread(room: &Room, check_out: &str, next: Option<&NextGuests>) -> Vec<Detail> {
    let arrival = room.arrival.as_ref();
    let next_time = next.and_then(|next| next.check_in.as_ref()?.time.as_ref());
    let next_guests = next.and_then(|next| next.guests);
    let missing = [
        (Detail::GuestsLeaving, room.guests_leaving.is_none()),
        (
            Detail::CheckOut,
            room.check_out == Shown::NotFound && check_out.is_empty(),
        ),
        (
            Detail::CheckIn,
            arrival.is_some_and(|a| a.time == Shown::NotFound) && next_time.is_none(),
        ),
        (
            Detail::GuestsArriving,
            arrival.is_some() && next_guests.is_none(),
        ),
    ];
    missing
        .into_iter()
        .filter_map(|(detail, is_missing)| is_missing.then_some(detail))
        .collect()
}

/// Who comes after the cleaning. No `check_in`: nobody is booked yet.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct NextGuests {
    check_in: Option<CheckIn>,
    guests: Option<u8>,
}

/// `None` when neither source knows it.
fn next_guests(room: &Room, listed: Option<&CleaningRow>, day: Date) -> Option<NextGuests> {
    if let Some(arrival) = &room.arrival {
        return Some(arrival_on(day, arrival, listed));
    }
    if let Some(row) = listed.filter(|row| row.check_in.is_some()) {
        return Some(NextGuests {
            check_in: row.check_in.clone(),
            guests: row.guests,
        });
    }
    // The page names the first arrival after it was opened. Only a later day than this one is
    // the arrival after this cleaning.
    if let Some(next) = room.upcoming.as_ref().filter(|next| next.date > day) {
        let check_in = CheckIn {
            date: iso_day(next.date),
            time: None,
        };
        return Some(NextGuests {
            check_in: Some(check_in),
            guests: next.guests,
        });
    }
    listed.map(|_| NextGuests::default())
}

/// The page knows the arrivals of its own day. The list helps out when it is about the same
/// arrival.
fn arrival_on(day: Date, arrival: &Arrival, listed: Option<&CleaningRow>) -> NextGuests {
    let date = iso_day(day);
    let listed = listed.filter(|row| row.check_in.as_ref().is_some_and(|c| c.date == date));
    let listed_time = listed.and_then(|row| row.check_in.as_ref()?.time.clone());
    NextGuests {
        guests: arrival.guests.or(listed.and_then(|row| row.guests)),
        check_in: Some(CheckIn {
            time: arrival.time.time().map(str::to_owned).or(listed_time),
            date,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::krossbooking_csv::read_list;
    use crate::krossbooking_page::read_page;
    use time::Month;

    const PAGE: &str = include_str!("../fixtures/cleaning-page-2026-12-25.html");
    const TITLES: &str = "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator";
    /// As in the real list of that day: guests only arrive in the first room, and leave the
    /// second one.
    const ARRIVAL: &str = "9001;;Casa Aurora;Via Esempio 1;2026-12-25 16:00;2;;;Operator One";
    const DEPARTURE: &str = "9002;;Casa Canova;Via Esempio 2;2026-12-28;5;;;Operator One";
    const TURNOVER: &str = "9003;10:00;Casa Olivo;Via Esempio 3;2026-12-25;4;;;Operator Two";
    const ALL: [&str; 4] = [
        "Casa Canova",
        "Casa Olivo",
        "Camera Blu 2A",
        "Camera Blu 4A",
    ];

    fn day() -> Date {
        Date::from_calendar_date(2026, Month::December, 25).unwrap()
    }

    fn found_on(page: &str, rows: &[&str]) -> Result<Departures, KbError> {
        let list = read_list(&format!("{TITLES}\n{}", rows.join("\n"))).unwrap();
        departures(&list, &read_page(page, day()).unwrap(), day())
    }

    fn found(rows: &[&str]) -> Departures {
        found_on(PAGE, rows).unwrap()
    }

    fn names(found: &Departures) -> Vec<&str> {
        found.rows.iter().map(|d| d.row.name.as_str()).collect()
    }

    fn room<'a>(found: &'a Departures, name: &str) -> &'a Departure {
        found.rows.iter().find(|d| d.row.name == name).unwrap()
    }

    /// Date, time and guests of the next check-in.
    fn next(departure: &Departure) -> (Option<&str>, Option<&str>, Option<u8>) {
        let check_in = departure.row.check_in.as_ref();
        (
            check_in.map(|c| c.date.as_str()),
            check_in.and_then(|c| c.time.as_deref()),
            departure.row.guests,
        )
    }

    #[test]
    fn every_room_that_guests_leave_is_cleaned_whatever_the_list_has() {
        for rows in [&[ARRIVAL, DEPARTURE, TURNOVER][..], &[ARRIVAL], &[]] {
            assert_eq!(names(&found(rows)), ALL);
        }
    }

    #[test]
    fn the_operator_does_not_count() {
        let other = PAGE.replace(" selected", "");
        let nobody = DEPARTURE.replace("Operator One", "");
        assert_eq!(names(&found_on(&other, &[&nobody]).unwrap()), ALL);
    }

    #[test]
    fn the_list_adds_what_the_page_does_not_have() {
        let found = found(&[DEPARTURE]);
        let listed = room(&found, "Casa Canova");
        assert_eq!(
            (listed.room_id.as_str(), listed.guests_leaving),
            ("13", Some(6))
        );
        assert_eq!(listed.row.address, "Via Esempio 2");
        assert_eq!(next(listed), (Some("2026-12-28"), None, Some(5)));
        assert!(listed.is_listed && listed.next_known && !listed.same_day);

        let other = room(&found, "Camera Blu 2A");
        assert!(!other.is_listed);
        assert_eq!(
            (other.row.id.as_str(), other.row.address.as_str()),
            ("", "")
        );
        assert_eq!(other.guests_leaving, Some(1));
    }

    #[test]
    fn the_time_that_guests_leave_is_from_the_page_or_else_from_the_list() {
        let label = "<i class=\"fa fa-sign-out\"></i> Departure";
        let with_time = format!("{label} - <i class=\"fa fa-clock-o\"></i> 11:00");
        let page = PAGE.replace(label, &with_time);
        let check_out = |page: &str, rows: &[&str]| {
            let found = found_on(page, rows).unwrap();
            room(&found, "Casa Olivo").row.check_out.clone()
        };
        assert_eq!(check_out(&page, &[]), "11:00");
        assert_eq!(check_out(&page, &[TURNOVER]), "11:00");
        assert_eq!(check_out(PAGE, &[TURNOVER]), "10:00");
        assert_eq!(check_out(PAGE, &[]), "");
    }

    #[test]
    fn the_page_tells_the_next_guests_only_of_a_later_day() {
        let page = |date: &str| {
            let old = "6 guests</label><br>Arrival: 23/12/2026";
            assert!(PAGE.contains(old));
            PAGE.replacen(old, &format!("3 guests</label><br>Arrival: {date}"), 1)
        };
        let next_on = |date: &str, rows: &[&str]| {
            let found = found_on(&page(date), rows).unwrap();
            let canova = room(&found, "Casa Canova").clone();
            let (date, time, guests) = next(&canova);
            assert_eq!(time, None);
            (canova.next_known, date.map(str::to_owned), guests)
        };
        let later = (true, Some("2026-12-30".to_owned()), Some(3));
        let unknown = (false, None, None);
        assert_eq!(next_on("30/12/2026", &[]), later);
        // The page was opened before this day, so its first arrival is an older one.
        assert_eq!(next_on("23/12/2026", &[]), unknown);
        assert_eq!(next_on("25/12/2026", &[]), unknown);

        // The list knows better, and an empty date in it means that nobody is booked yet.
        let listed = (true, Some("2026-12-28".to_owned()), Some(5));
        assert_eq!(next_on("30/12/2026", &[DEPARTURE]), listed);
        let nobody = DEPARTURE.replace("2026-12-28;5", ";");
        assert_eq!(next_on("23/12/2026", &[&nobody]), (true, None, None));
        assert_eq!(next_on("30/12/2026", &[&nobody]), later);
    }

    #[test]
    fn a_turnover_takes_its_arrival_from_the_page() {
        for listed in ["2026-12-25", "2026-12-25 18:00", "2026-12-27 18:00", ""] {
            let row = TURNOVER.replace("2026-12-25;4", &format!("{listed};2"));
            let found = found(&[&row]);
            let olivo = room(&found, "Casa Olivo");
            assert!(olivo.same_day && olivo.next_known);
            assert_eq!(next(olivo), (Some("2026-12-25"), Some("15:00"), Some(4)));
        }
    }

    #[test]
    fn the_list_helps_out_when_the_page_has_no_time() {
        let page = PAGE.replace("<i class=\"fa fa-clock-o\"></i>  15:00", "");
        assert_ne!(page, PAGE);
        let listed = |date: &str| {
            let row = TURNOVER.replace("2026-12-25", date);
            let found = found_on(&page, &[&row]).unwrap();
            let check_in = room(&found, "Casa Olivo").row.check_in.clone().unwrap();
            assert_eq!(check_in.date, "2026-12-25");
            check_in.time
        };
        assert_eq!(listed("2026-12-25 18:00").as_deref(), Some("18:00"));
        assert_eq!(listed("2026-12-27 18:00"), None);
    }

    #[test]
    fn the_list_helps_out_when_the_page_has_changed() {
        let page = PAGE
            .replace("fa-user", "fa-person")
            .replace("fa-sign-out", "fa-leave")
            .replace("fa-clock-o", "fa-clock");
        let unread = |rows: &[&str]| {
            let found = found_on(&page, rows).unwrap();
            assert_eq!(names(&found), ALL);
            room(&found, "Casa Olivo").unread.clone()
        };
        use Detail::{CheckIn, CheckOut, GuestsArriving, GuestsLeaving};
        assert_eq!(
            unread(&[]),
            [GuestsLeaving, CheckOut, CheckIn, GuestsArriving]
        );
        let listed = TURNOVER.replace("2026-12-25", "2026-12-25 18:00");
        assert_eq!(unread(&[&listed]), [GuestsLeaving]);
        // Another arrival says nothing about this one.
        let later = TURNOVER.replace("2026-12-25", "2026-12-28 18:00");
        assert_eq!(unread(&[&later]), [GuestsLeaving, CheckIn, GuestsArriving]);
    }

    #[test]
    fn a_time_that_krossbooking_does_not_give_is_not_a_problem() {
        let found = found(&[]);
        assert!(found.rows.iter().all(|d| d.row.check_out.is_empty()));
        assert!(found.rows.iter().all(|d| d.unread.is_empty()));
    }

    #[test]
    fn capital_letters_and_spaces_in_a_name_do_not_count() {
        let row = DEPARTURE.replace("Casa Canova", " CASA   canova ");
        assert!(room(&found(&[&row]), "Casa Canova").is_listed);
    }

    #[test]
    fn a_room_that_is_not_on_the_page_is_told() {
        let row = DEPARTURE.replace("Casa Canova", "Casa Nuova");
        let found = found(&[&row, ARRIVAL, TURNOVER]);
        assert_eq!(names(&found), ALL);
        assert_eq!(found.not_found, ["Casa Nuova"]);
    }

    #[test]
    fn a_departure_with_a_name_that_is_there_twice_is_refused() {
        let twice = PAGE.replace("Casa Aurora", "Casa Canova");
        assert_eq!(
            found_on(&twice, &[]),
            Err(KbError::SameName("Casa Canova".into()))
        );
        // Nobody leaves these two, so it does not matter.
        let twice = PAGE.replace("Casa Aurora", "Casa Bellini");
        assert_eq!(names(&found_on(&twice, &[]).unwrap()), ALL);
    }
}
