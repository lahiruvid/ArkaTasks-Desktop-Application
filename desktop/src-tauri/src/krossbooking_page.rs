//! Reads Krossbooking's cleaning page. It has every room of the hotel and says which ones are
//! left on that day. The page is a website and can change at any time, so it counts only when
//! all of it is understood: its day, every room and its own totals.

use dom_query::{Document, NodeRef, Selection};
use time::macros::format_description;
use time::{Date, Time};

use crate::krossbooking::{KbError, Totals};
use crate::krossbooking_csv::plain_text;

/// About ten times a page of 100 rooms.
pub const MAX_BYTES: usize = 3_000_000;

/// The guests who arrive on this day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Arrival {
    /// HH:mm, when the page has a time.
    pub time: Option<String>,
}

/// One room of the hotel on one day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Room {
    /// Krossbooking's own number of the room. It never changes.
    pub id: String,
    pub name: String,
    /// Empty when nobody is chosen.
    pub operator: String,
    /// Guests leave on this day.
    pub is_departure: bool,
    /// How many guests leave.
    pub guests_leaving: Option<u8>,
    pub arrival: Option<Arrival>,
}

/// The whole page: every room, and every operator who can be chosen for one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleaningPage {
    pub rooms: Vec<Room>,
    pub operators: Vec<String>,
}

pub fn read_page(text: &str, day: Date) -> Result<CleaningPage, KbError> {
    if text.len() > MAX_BYTES {
        return Err(unreadable("it is too big"));
    }
    let page = Document::from(text);
    let rows = page.select("tr.roomrow");
    if rows.is_empty() && page.select("input[type=password]").exists() {
        return Err(KbError::LoginExpired);
    }
    check_day(&page, day)?;
    let rooms = rows
        .iter()
        .map(|row| read_room(&row))
        .collect::<Result<Vec<_>, _>>()?;
    check_totals(&page, &rooms)?;
    let operators = page
        .select("tr.roomrow select[id^=cod_user_] option")
        .iter()
        .map(|option| option.text().trim().to_owned())
        .filter(|name| !name.is_empty())
        .collect();
    Ok(CleaningPage { rooms, operators })
}

fn unreadable(reason: &'static str) -> KbError {
    tracing::warn!(reason, "the cleaning page cannot be read");
    KbError::PageUnreadable
}

/// The page must be about the day that was asked for.
fn check_day(page: &Document, day: Date) -> Result<(), KbError> {
    let shown = page.select("input#date").attr("value").and_then(|value| {
        Date::parse(value.trim(), format_description!("[day]/[month]/[year]")).ok()
    });
    match shown {
        Some(shown) if shown == day => Ok(()),
        Some(_) => Err(unreadable("it shows another day")),
        None => Err(unreadable("it has no date")),
    }
}

fn read_room(row: &Selection) -> Result<Room, KbError> {
    let name = plain_text(&row.select("td:first-child b").text(), 200)
        .filter(|name| !name.is_empty())
        .ok_or_else(|| unreadable("a room has no name"))?;
    let is_departure = row.has_class("rowdep");
    let guests_leaving = labels(row, "label-danger", "fa-sign-out")
        .iter()
        .filter_map(|label| text_after(label, "fa-user")?.parse::<u8>().ok())
        .reduce(u8::saturating_add);
    let arrival = row.has_class("rowarr").then(|| Arrival {
        time: labels(row, "label-success", "fa-sign-in")
            .iter()
            .find_map(|label| read_time(&text_after(label, "fa-clock-o")?)),
    });
    let operator = row
        .select("select[id^=cod_user_] option[selected]")
        .text()
        .trim()
        .to_owned();
    Ok(Room {
        id: room_id(row)?,
        name,
        operator,
        is_departure,
        guests_leaving,
        arrival,
    })
}

/// The number is in two places of the row. They must not contradict each other.
fn room_id(row: &Selection) -> Result<String, KbError> {
    let number_in = |tag: &str, prefix: &str| {
        let id = row.select(&format!("{tag}[id^={prefix}]")).attr("id")?;
        let number = id.strip_prefix(prefix)?;
        let ok = (1..=20).contains(&number.len()) && number.bytes().all(|b| b.is_ascii_digit());
        ok.then(|| number.to_owned())
    };
    let operator_list = number_in("select", "cod_user_");
    let maintenance = number_in("td", "manutenzione");
    match (operator_list, maintenance) {
        (Some(a), Some(b)) if a != b => Err(unreadable("a room has two numbers")),
        (Some(id), _) | (None, Some(id)) => Ok(id),
        (None, None) => Err(unreadable("a room has no number")),
    }
}

/// The coloured labels of a row that have this icon.
fn labels<'a>(row: &Selection<'a>, class: &str, icon: &str) -> Vec<Selection<'a>> {
    row.select(&format!("span.label.{class}"))
        .iter()
        .filter(|label| label.select(&format!("i.{icon}")).exists())
        .collect()
}

/// The text right after an icon, such as `6` after the little person.
fn text_after(label: &Selection, icon: &str) -> Option<String> {
    let selection = label.select(&format!("i.{icon}"));
    let node: &NodeRef = selection.nodes().first()?;
    let text = node.next_sibling().filter(NodeRef::is_text)?.text();
    Some(text.trim().to_owned())
}

fn read_time(text: &str) -> Option<String> {
    let minutes = format_description!("[hour]:[minute]");
    let time = Time::parse(text, minutes).ok();
    if time.is_none() && !text.is_empty() {
        tracing::warn!("an arrival time on the cleaning page cannot be read");
    }
    time?.format(minutes).ok()
}

/// The page counts its departures itself. Other numbers mean that a room was not understood.
fn check_totals(page: &Document, rooms: &[Room]) -> Result<(), KbError> {
    let on_page = read_totals(page).ok_or_else(|| unreadable("it has no total of departures"))?;
    let leaving = || rooms.iter().filter(|room| room.is_departure);
    let read = Totals {
        rooms: leaving().count(),
        guests: leaving()
            .map(|room| usize::from(room.guests_leaving.unwrap_or(0)))
            .sum(),
    };
    if read == on_page {
        Ok(())
    } else {
        tracing::warn!(?on_page, ?read, "the totals of the cleaning page differ");
        Err(KbError::TotalsDiffer { on_page, read })
    }
}

/// `Total departures: 4 rooms / 12 guests`
fn read_totals(page: &Document) -> Option<Totals> {
    let line = page
        .select("p")
        .iter()
        .map(|line| line.text().trim().to_owned())
        .find(|text| text.starts_with("Total departures"))?;
    let (_, numbers) = line.split_once(':')?;
    let (rooms, guests) = numbers.split_once('/')?;
    let number = |text: &str| text.split_whitespace().next()?.parse().ok();
    Some(Totals {
        rooms: number(rooms)?,
        guests: number(guests)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::Month;

    /// A real page of 25/12/2026 as Krossbooking sent it, with invented names. When
    /// Krossbooking changes its page, save a new one next to it.
    const PAGE: &str = include_str!("../fixtures/cleaning-page-2026-12-25.html");

    fn day() -> Date {
        Date::from_calendar_date(2026, Month::December, 25).unwrap()
    }

    fn read(text: &str) -> Result<Vec<Room>, KbError> {
        read_page(text, day()).map(|page| page.rooms)
    }

    /// The page with one thing changed.
    fn with(old: &str, new: &str) -> String {
        assert!(PAGE.contains(old), "{old}");
        PAGE.replacen(old, new, 1)
    }

    #[test]
    fn reads_every_room_of_the_real_page() {
        let rooms = read(PAGE).unwrap();
        assert_eq!(rooms.len(), 28);
        let departures = rooms
            .iter()
            .filter(|room| room.is_departure)
            .map(|room| (room.id.as_str(), room.name.as_str(), room.guests_leaving))
            .collect::<Vec<_>>();
        assert_eq!(
            departures,
            [
                ("13", "Casa Canova", Some(6)),
                ("25", "Casa Olivo", Some(4)),
                ("34", "Camera Blu 2A", Some(1)),
                ("36", "Camera Blu 4A", Some(1)),
            ]
        );
        let of_operator = rooms
            .iter()
            .filter(|room| room.operator == "Operator One")
            .map(|room| room.id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(of_operator, ["11", "13"]);
    }

    #[test]
    fn a_turnover_has_the_time_of_the_arrival() {
        let rooms = read(PAGE).unwrap();
        let room = |id: &str| rooms.iter().find(|room| room.id == id).unwrap();
        let time = |time: Option<&str>| {
            Some(Arrival {
                time: time.map(Into::into),
            })
        };
        assert_eq!(room("25").arrival, time(Some("15:00")));
        assert_eq!(room("13").arrival, None);
        // Guests only arrive.
        assert_eq!(
            (room("11").is_departure, &room("11").arrival),
            (false, &time(Some("16:00")))
        );
        assert_eq!(room("38").arrival, time(None));
    }

    #[test]
    fn other_totals_refuse_the_page() {
        let differ = |rooms, guests| KbError::TotalsDiffer {
            on_page: Totals { rooms, guests },
            read: Totals {
                rooms: 4,
                guests: 12,
            },
        };
        let totals = "4 rooms / 12 guests";
        assert_eq!(
            read(&with(totals, "5 rooms / 12 guests")),
            Err(differ(5, 12))
        );
        let error = read(&with(totals, "4 rooms / 13 guests")).unwrap_err();
        assert_eq!(error, differ(4, 13));
        assert_eq!(
            error.to_string(),
            "Krossbooking's page says 4 departures and 13 guests, but ArkaTasks read 4 and 12."
        );
    }

    #[test]
    fn a_renamed_class_or_icon_is_noticed() {
        for changed in [
            PAGE.replace("rowdep", "row-departure"),
            PAGE.replace("fa-sign-out", "fa-leave"),
            PAGE.replace("fa-user", "fa-person"),
            with("roomrow  rowdep", "roomrow  rowper"),
        ] {
            let error = read(&changed).unwrap_err();
            assert!(matches!(error, KbError::TotalsDiffer { .. }), "{error}");
        }
    }

    #[test]
    fn a_page_that_is_not_understood_is_refused() {
        for changed in [
            String::new(),
            "{\"error\":true}".into(),
            "<html><body>Something else</body></html>".into(),
            with("value=\"25/12/2026\"", "value=\"24/12/2026\""),
            with("value=\"25/12/2026\"", "value=\"soon\""),
            with("Total departures", "Total checkouts"),
            with("4 rooms / 12 guests", "many"),
            PAGE.replace("<b>", "<strong>").replace("</b>", "</strong>"),
            with("id=\"cod_user_13\"", "id=\"cod_user_14\""),
            PAGE.replace("cod_user_", "operator_")
                .replace("manutenzione", "maintenance_"),
            " ".repeat(MAX_BYTES + 1),
        ] {
            assert_eq!(read(&changed), Err(KbError::PageUnreadable));
        }
    }

    #[test]
    fn the_login_page_means_log_in_again() {
        let login = "<!DOCTYPE html><html><body><form><input type=\"password\"></form></body>";
        assert_eq!(read(login), Err(KbError::LoginExpired));
    }

    #[test]
    fn the_number_of_a_room_can_be_in_one_place_only() {
        let rooms = read(&PAGE.replace("cod_user_", "operator_")).unwrap();
        assert_eq!(rooms[0].id, "11");
    }
}
