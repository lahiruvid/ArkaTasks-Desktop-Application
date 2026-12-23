//! The cleanings of one day, from Krossbooking's two sources. The list (CSV) has the rooms of
//! every operator, also rooms where guests only arrive. The cleaning page says where guests
//! leave. A cleaning is a room of the owner's operator that guests leave on that day.

use serde::Serialize;
use time::macros::format_description;
use time::Date;

use crate::krossbooking::KbError;
use crate::krossbooking_csv::{CheckIn, CleaningList, CleaningRow};
use crate::krossbooking_page::{CleaningPage, Room};

/// One room to clean.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Departure {
    #[serde(flatten)]
    pub row: CleaningRow,
    /// Krossbooking's own number of the room. It never changes.
    pub room_id: String,
    pub guests_leaving: Option<u8>,
    /// The next guests arrive on the same day.
    pub same_day: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Departures {
    pub rows: Vec<Departure>,
    /// Rows of the list that could not be read.
    pub skipped: usize,
    /// Rooms of the operator that are in the list and not on the page.
    pub not_found: Vec<String>,
}

pub fn departures(
    list: CleaningList,
    page: &CleaningPage,
    operator: &str,
    day: Date,
) -> Result<Departures, KbError> {
    let rooms = &page.rooms;
    if rooms.is_empty() && !list.rows.is_empty() {
        return Err(KbError::PageUnreadable);
    }
    // With a wrong name no room would match, and every coming job would go away.
    if !rooms.is_empty() && !page.operators.iter().any(|name| same(name, operator)) {
        return Err(KbError::UnknownOperator);
    }
    let mut result = Departures {
        skipped: list.skipped,
        ..Departures::default()
    };
    for row in list.rows {
        if !same(&row.operator, operator) {
            continue;
        }
        match room_of(&row, rooms)? {
            None => result.not_found.push(row.name),
            Some(room) if room.is_departure => result.rows.push(departure(row, room, day)?),
            Some(_) => {}
        }
    }
    warn_about_missing(&result, rooms, operator);
    Ok(result)
}

/// Compares names as a person does: capital letters and extra spaces do not count.
fn same(a: &str, b: &str) -> bool {
    let plain = |text: &str| {
        let words = text.split_whitespace().collect::<Vec<_>>();
        words.join(" ").to_lowercase()
    };
    plain(a) == plain(b)
}

/// The name is all that the two sources have in common, so it must be there once.
fn room_of<'a>(row: &CleaningRow, rooms: &'a [Room]) -> Result<Option<&'a Room>, KbError> {
    let mut found = rooms.iter().filter(|room| same(&room.name, &row.name));
    let room = found.next();
    if found.next().is_some() {
        return Err(KbError::SameName(row.name.clone()));
    }
    Ok(room)
}

fn departure(row: CleaningRow, room: &Room, day: Date) -> Result<Departure, KbError> {
    let check_in = match &room.arrival {
        Some(arrival) => Some(arrival_on(
            day,
            arrival.time.clone(),
            row.check_in.as_ref(),
        )?),
        None => row.check_in.clone(),
    };
    Ok(Departure {
        room_id: room.id.clone(),
        guests_leaving: room.guests_leaving,
        same_day: room.arrival.is_some(),
        row: CleaningRow { check_in, ..row },
    })
}

/// The page knows the arrivals of its own day. The list helps out with the time.
fn arrival_on(
    day: Date,
    time: Option<String>,
    listed: Option<&CheckIn>,
) -> Result<CheckIn, KbError> {
    let date = day
        .format(format_description!("[year]-[month]-[day]"))
        .map_err(|_| KbError::PageUnreadable)?;
    let time = time.or_else(|| listed.filter(|l| l.date == date)?.time.clone());
    Ok(CheckIn { date, time })
}

/// The page also shows the operators. A departure of this operator that the list does not have
/// can be a change between the two downloads: the next sync brings it.
fn warn_about_missing(found: &Departures, rooms: &[Room], operator: &str) {
    let missing = rooms
        .iter()
        .filter(|room| room.is_departure && same(&room.operator, operator))
        .filter(|room| found.rows.iter().all(|row| row.room_id != room.id))
        .count();
    if missing > 0 {
        tracing::warn!(missing, "departures on the page that are not in the list");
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
    const DEPARTURE: &str = "9002;;Casa Canova;Via Esempio 2;2026-12-28;4;;;Operator One";
    const TURNOVER: &str = "9003;10:00;Casa Olivo;Via Esempio 3;2026-12-25;4;;;Operator One";

    fn day() -> Date {
        Date::from_calendar_date(2026, Month::December, 25).unwrap()
    }

    fn found(operator: &str, rows: &[&str]) -> Result<Departures, KbError> {
        let list = read_list(&format!("{TITLES}\n{}", rows.join("\n"))).unwrap();
        departures(list, &read_page(PAGE, day()).unwrap(), operator, day())
    }

    fn names(found: &Departures) -> Vec<&str> {
        found.rows.iter().map(|d| d.row.name.as_str()).collect()
    }

    #[test]
    fn only_rooms_that_guests_leave_are_cleaned() {
        let found = found("Operator One", &[ARRIVAL, DEPARTURE]).unwrap();
        assert_eq!(names(&found), ["Casa Canova"]);
        let departure = &found.rows[0];
        assert_eq!(
            (departure.room_id.as_str(), departure.guests_leaving),
            ("13", Some(6))
        );
        // The next guests are the ones of the list.
        assert!(!departure.same_day);
        assert_eq!(departure.row.guests, Some(4));
        assert_eq!(
            departure.row.check_in.as_ref().map(|c| c.date.as_str()),
            Some("2026-12-28")
        );
        assert!(found.not_found.is_empty());
    }

    #[test]
    fn a_turnover_takes_its_arrival_from_the_page() {
        for listed in ["2026-12-25", "2026-12-25 18:00", "2026-12-27 18:00", ""] {
            let row = TURNOVER.replace("2026-12-25", listed);
            let found = found("Operator One", &[&row]).unwrap();
            assert!(found.rows[0].same_day);
            let check_in = found.rows[0].row.check_in.as_ref().unwrap();
            assert_eq!(
                (check_in.date.as_str(), check_in.time.as_deref()),
                ("2026-12-25", Some("15:00"))
            );
        }
    }

    #[test]
    fn rooms_of_other_operators_are_left_out() {
        let other = DEPARTURE.replace("Operator One", "Operator Two");
        let nobody = TURNOVER.replace("Operator One", "");
        let found = found(" operator  ONE", &[ARRIVAL, &other, &nobody]).unwrap();
        assert_eq!(found, Departures::default());
    }

    #[test]
    fn capital_letters_and_spaces_in_a_name_do_not_count() {
        let row = DEPARTURE.replace("Casa Canova", " CASA   canova ");
        assert_eq!(found("Operator One", &[&row]).unwrap().rows.len(), 1);
    }

    #[test]
    fn a_room_that_is_not_on_the_page_is_told() {
        let row = DEPARTURE.replace("Casa Canova", "Casa Nuova");
        let found = found("Operator One", &[&row, TURNOVER]).unwrap();
        assert_eq!(names(&found), ["Casa Olivo"]);
        assert_eq!(found.not_found, ["Casa Nuova"]);
    }

    #[test]
    fn a_name_that_is_there_twice_is_refused() {
        let page = PAGE.replace("Casa Aurora", "Casa Canova");
        let list = read_list(&format!("{TITLES}\n{DEPARTURE}")).unwrap();
        let page = read_page(&page, day()).unwrap();
        assert_eq!(
            departures(list, &page, "Operator One", day()),
            Err(KbError::SameName("Casa Canova".into()))
        );
    }

    #[test]
    fn an_operator_that_krossbooking_does_not_know_is_refused() {
        assert_eq!(
            found("Operator Onne", &[ARRIVAL, DEPARTURE]),
            Err(KbError::UnknownOperator)
        );
    }

    #[test]
    fn a_page_without_rooms_is_refused_when_the_list_has_some() {
        let empty = CleaningPage {
            rooms: vec![],
            operators: vec![],
        };
        let list = read_list(&format!("{TITLES}\n{DEPARTURE}")).unwrap();
        assert_eq!(
            departures(list, &empty, "Operator One", day()),
            Err(KbError::PageUnreadable)
        );
    }
}
