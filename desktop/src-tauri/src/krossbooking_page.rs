//! Reads Krossbooking's cleaning page. It has every room of the hotel and says which ones are
//! left on that day. The page is a website and can change at any time, so it counts only when
//! all of it is understood: its day, every room and its own totals.
//!
//! The page follows the language of its window. Rooms are read from classes, icons, numbers and
//! dates, which are the same in every language.

use dom_query::{Document, NodeRef, Selection};
use time::macros::format_description;
use time::{Date, Time};

use crate::krossbooking::{KbError, Totals};
use crate::krossbooking_csv::plain_text;

/// About ten times a page of 100 rooms.
pub const MAX_BYTES: usize = 3_000_000;

/// How the lines with the page's own counts start, in English and in Italian.
const DEPARTURES_TITLES: [&str; 2] = ["Total departures", "Totale partenze"];
const ARRIVALS_TITLES: [&str; 2] = ["Total arrivals", "Totale arrivi"];
/// The field with the day of the page.
const DATE: &str = "input#date";
/// The little people in front of a number of guests.
const PEOPLE: &str = "i.fa-user, i.fa-male, i.fa-child";

/// The guests who arrive on this day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Arrival {
    /// HH:mm, when the page has a time.
    pub time: Option<String>,
    pub guests: Option<u8>,
}

/// The first arrival on or after the day the page was opened. It is not about the day that the
/// page shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upcoming {
    pub date: Date,
    pub guests: Option<u8>,
}

/// One room of the hotel on one day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Room {
    /// Krossbooking's own number of the room. It never changes.
    pub id: String,
    pub name: String,
    /// Guests leave on this day.
    pub is_departure: bool,
    /// How many guests leave.
    pub guests_leaving: Option<u8>,
    /// HH:mm at which they leave, when the page has a time.
    pub check_out: Option<String>,
    pub arrival: Option<Arrival>,
    pub upcoming: Option<Upcoming>,
}

/// The whole page: every room, and what the page itself counts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleaningPage {
    pub rooms: Vec<Room>,
    /// Its departures.
    pub total: Totals,
    /// Rooms where guests arrive, when the page has that number.
    pub arrivals: Option<usize>,
}

impl CleaningPage {
    /// The rooms that guests leave.
    pub fn departures(&self) -> impl Iterator<Item = &Room> {
        self.rooms.iter().filter(|room| room.is_departure)
    }

    /// The same count as `total`, from the rooms that were read.
    pub fn total_read(&self) -> Totals {
        Totals {
            rooms: self.departures().count(),
            guests: self
                .departures()
                .map(|room| usize::from(room.guests_leaving.unwrap_or(0)))
                .sum(),
        }
    }

    /// Other numbers than the page's own mean that a room was not understood.
    pub fn check_totals(&self) -> Result<(), KbError> {
        let (on_page, read) = (self.total, self.total_read());
        if read == on_page {
            Ok(())
        } else {
            Err(KbError::TotalsDiffer { on_page, read })
        }
    }

    /// Another number than the page's own means that a room can miss its arrival, and with it
    /// the mark that it is urgent.
    pub fn check_arrivals(&self) -> Result<(), KbError> {
        let arrivals = self.rooms.iter().filter(|room| room.arrival.is_some());
        let (on_page, read) = (self.arrivals, arrivals.count());
        if on_page == Some(read) {
            Ok(())
        } else {
            Err(KbError::ArrivalsDiffer { on_page, read })
        }
    }
}

pub fn read_page(text: &str, day: Date) -> Result<CleaningPage, KbError> {
    if text.len() > MAX_BYTES {
        return Err(KbError::PageUnreadable("it is too big"));
    }
    let page = Document::from(text);
    let rows = page.select("tr.roomrow");
    if rows.is_empty() && !page.select(DATE).exists() {
        return Err(KbError::NotTheCleaningPage);
    }
    check_day(&page, day)?;
    if rows.is_empty() {
        // Every room is there every day. Without this check a changed page would look like a
        // day without cleanings.
        return Err(KbError::PageUnreadable("it has no rooms"));
    }
    Ok(CleaningPage {
        rooms: rows
            .iter()
            .map(|row| read_room(&row))
            .collect::<Result<_, _>>()?,
        total: read_total(&page, &DEPARTURES_TITLES)
            .ok_or(KbError::PageUnreadable("it has no total of departures"))?,
        arrivals: read_total(&page, &ARRIVALS_TITLES).map(|total| total.rooms),
    })
}

/// The page must be about the day that was asked for.
fn check_day(page: &Document, day: Date) -> Result<(), KbError> {
    let shown = page
        .select(DATE)
        .attr("value")
        .and_then(|value| read_date(&value));
    match shown {
        Some(shown) if shown == day => Ok(()),
        Some(_) => Err(KbError::PageUnreadable("it shows another day")),
        None => Err(KbError::PageUnreadable("it has no date")),
    }
}

/// `25/12/2026`, in both languages
fn read_date(text: &str) -> Option<Date> {
    Date::parse(text.trim(), format_description!("[day]/[month]/[year]")).ok()
}

fn read_room(row: &Selection) -> Result<Room, KbError> {
    let name = read_name(row).ok_or(KbError::PageUnreadable("a room has no name"))?;
    let leaving = labels(row, "label-danger", "fa-sign-out");
    Ok(Room {
        id: room_id(row)?,
        name,
        is_departure: row.has_class("rowdep"),
        guests_leaving: leaving
            .iter()
            .filter_map(read_guests)
            .reduce(u8::saturating_add),
        // The room is free when the last ones have left.
        check_out: leaving.iter().filter_map(label_time).max(),
        arrival: row.has_class("rowarr").then(|| read_arrival(row)),
        upcoming: read_upcoming(row),
    })
}

/// The first text in bold. A remark such as "blocked" can come after it.
fn read_name(row: &Selection) -> Option<String> {
    let bold = row.select("td:first-child b");
    let name = bold
        .nodes()
        .first()?
        .children_it(false)
        .filter(NodeRef::is_text)
        .map(|node| node.text())
        .find(|text| !text.trim().is_empty())?;
    plain_text(&name, 200)
}

fn read_arrival(row: &Selection) -> Arrival {
    let labels = labels(row, "label-success", "fa-sign-in");
    Arrival {
        time: labels.iter().find_map(label_time),
        guests: labels.iter().find_map(read_guests),
    }
}

/// `<label>5 guests</label><br>Arrival: 27/12/2026`
fn read_upcoming(row: &Selection) -> Option<Upcoming> {
    let label = row.select("td > label.label-primary");
    let cell = label.parent().text();
    let date = cell.split_whitespace().rev().find_map(read_date)?;
    let guests = label.text().split_whitespace().next()?.parse().ok();
    Some(Upcoming { date, guests })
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
        (Some(a), Some(b)) if a != b => Err(KbError::PageUnreadable("a room has two numbers")),
        (Some(id), _) | (None, Some(id)) => Ok(id),
        (None, None) => Err(KbError::PageUnreadable("a room has no number")),
    }
}

/// The coloured labels of a row that have this icon.
fn labels<'a>(row: &Selection<'a>, class: &str, icon: &str) -> Vec<Selection<'a>> {
    row.select(&format!("span.label.{class}"))
        .iter()
        .filter(|label| label.select(&format!("i.{icon}")).exists())
        .collect()
}

/// Most hotels have one number of guests, after the little person. Others count adults and
/// children apart: there the tooltip has all of them, as `2 Adults<br>1 Children<br>`, in the
/// language of the window.
fn read_guests(label: &Selection) -> Option<u8> {
    let tooltip = label.attr("title").unwrap_or_default();
    let kinds = tooltip
        .split(['<', '>', '\n'])
        .filter_map(|line| line.split_whitespace().next());
    let people = label.select(PEOPLE);
    add_up(kinds).or_else(|| add_up(people.nodes().iter().filter_map(text_after)))
}

/// `None` when none of the texts is a number.
fn add_up(texts: impl Iterator<Item = impl AsRef<str>>) -> Option<u8> {
    texts
        .filter_map(|text| text.as_ref().parse().ok())
        .reduce(u8::saturating_add)
}

/// The text right after an icon.
fn text_after(icon: &NodeRef) -> Option<String> {
    let text = icon.next_sibling().filter(NodeRef::is_text)?.text();
    Some(text.trim().to_owned())
}

/// The time after the little clock, as HH:mm.
fn label_time(label: &Selection) -> Option<String> {
    let text = text_after(label.select("i.fa-clock-o").nodes().first()?)?;
    let minutes = format_description!("[hour]:[minute]");
    let time = Time::parse(&text, format_description!("[hour padding:none]:[minute]")).ok();
    if time.is_none() && !text.is_empty() {
        tracing::warn!("a time on the cleaning page cannot be read");
    }
    time?.format(minutes).ok()
}

/// `Total departures: 4 rooms / 12 guests` or `Totale partenze: 3 camere / 7 ospiti`
fn read_total(page: &Document, titles: &[&str]) -> Option<Totals> {
    let line = page
        .select("p")
        .iter()
        .map(|line| line.text().trim().to_owned())
        .find(|text| titles.iter().any(|title| text.starts_with(title)))?;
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
    /// The rows and totals that Krossbooking showed for the same day in Italian.
    const ITALIAN: &str = include_str!("../fixtures/cleaning-page-2026-12-25-it.html");
    /// The rows and totals of 27/12/2026 in a hotel that counts adults and children apart.
    const ADULTS: &str = include_str!("../fixtures/cleaning-page-2026-12-27-adults.html");

    fn date(year: i32, month: Month, day: u8) -> Date {
        Date::from_calendar_date(year, month, day).unwrap()
    }

    fn day() -> Date {
        date(2026, Month::December, 25)
    }

    fn read(text: &str) -> Result<CleaningPage, KbError> {
        read_page(text, day())
    }

    /// The page with one thing changed.
    fn with(old: &str, new: &str) -> String {
        assert!(PAGE.contains(old), "{old}");
        PAGE.replacen(old, new, 1)
    }

    /// Number, name and leaving guests of the rooms that guests leave.
    fn departures(page: &CleaningPage) -> Vec<(&str, &str, Option<u8>)> {
        page.departures()
            .map(|room| (room.id.as_str(), room.name.as_str(), room.guests_leaving))
            .collect()
    }

    #[test]
    fn reads_the_real_page_in_both_languages() {
        for text in [PAGE, ITALIAN] {
            let page = read(text).unwrap();
            assert_eq!(page.rooms.len(), 28);
            assert_eq!(
                departures(&page),
                [
                    ("13", "Casa Canova", Some(6)),
                    ("25", "Casa Olivo", Some(4)),
                    ("34", "Camera Blu 2A", Some(1)),
                    ("36", "Camera Blu 4A", Some(1)),
                ]
            );
            let total = Totals {
                rooms: 4,
                guests: 12,
            };
            assert_eq!((page.total, page.total_read()), (total, total));
            assert_eq!(page.check_totals(), Ok(()));
            assert_eq!(page.arrivals, Some(5));
            assert_eq!(page.check_arrivals(), Ok(()));
        }
    }

    #[test]
    fn every_italian_day_has_the_departures_of_its_page() {
        for (day, text, expected) in [
            (
                date(2026, Month::December, 24),
                include_str!("../fixtures/cleaning-page-2026-12-24-it.html"),
                &["23", "37", "29"][..],
            ),
            (day(), ITALIAN, &["13", "25", "34", "36"]),
            (
                date(2027, Month::January, 11),
                include_str!("../fixtures/cleaning-page-2027-01-11-it.html"),
                &["40"],
            ),
            // Rooms, but nobody leaves: a good page.
            (
                date(2027, Month::January, 20),
                include_str!("../fixtures/cleaning-page-2027-01-20-it.html"),
                &[],
            ),
        ] {
            let page = read_page(text, day).unwrap();
            assert_eq!(page.rooms.len(), 28);
            assert_eq!(page.check_totals(), Ok(()));
            assert_eq!(page.check_arrivals(), Ok(()));
            let ids = page.departures().map(|r| r.id.as_str());
            assert_eq!(ids.collect::<Vec<_>>(), expected);
        }
    }

    #[test]
    fn reads_the_page_of_a_hotel_that_counts_adults() {
        let page = read_page(ADULTS, date(2026, Month::December, 27)).unwrap();
        assert_eq!(page.rooms.len(), 37);
        assert_eq!(
            departures(&page),
            [
                ("15", "#4 Tigli", Some(1)),
                ("30", "Casa Bosco 29", Some(2)),
                ("37", "Casa Menta", Some(2)),
            ]
        );
        assert_eq!(page.check_totals(), Ok(()));
        assert_eq!(page.check_arrivals(), Ok(()));
        let check_outs = page.departures().map(|room| room.check_out.as_deref());
        assert_eq!(
            check_outs.collect::<Vec<_>>(),
            [Some("10:00"), Some("09:00"), Some("10:00")]
        );
        let arrivals = page.rooms.iter().filter_map(|room| room.arrival.clone());
        let expected = Arrival {
            time: Some("15:00".into()),
            guests: Some(2),
        };
        assert_eq!(arrivals.collect::<Vec<_>>(), [expected]);
    }

    #[test]
    fn adults_and_children_are_all_guests() {
        let leaving = |tooltip: &str, people: &str| {
            let one_adult = "10:00 <i class=\"fa fa-male\"></i> 1 ";
            let text = ADULTS
                .replace("title=\"1 Adults<br>\n\"", &format!("title=\"{tooltip}\""))
                .replace(one_adult, &format!("10:00 {people} "));
            let page = read_page(&text, date(2026, Month::December, 27)).unwrap();
            let guests = page.departures().next().unwrap().guests_leaving;
            guests
        };
        let icons = "<i class=\"fa fa-male\"></i> 1 <i class=\"fa fa-child\"></i> 2";
        let new_icon = "<i class=\"fa fa-male\"></i> 1 <i class=\"fa fa-new\"></i> 2";
        for (tooltip, people) in [
            ("1 Adults<br>\n2 Children<br>\n", icons),
            // The tooltip has everyone, also when an icon is not known.
            ("1 Adulti<br>\n2 Bambini<br>\n", new_icon),
            ("", icons),
            ("Adults and children", icons),
        ] {
            assert_eq!(leaving(tooltip, people), Some(3), "{tooltip}");
        }
        assert_eq!(leaving("", ""), None);
    }

    #[test]
    fn a_turnover_has_the_time_and_guests_of_the_arrival() {
        let page = read(PAGE).unwrap();
        let room = |id: &str| page.rooms.iter().find(|room| room.id == id).unwrap();
        let arrival = |time: Option<&str>, guests| {
            Some(Arrival {
                time: time.map(Into::into),
                guests: Some(guests),
            })
        };
        assert_eq!(room("25").arrival, arrival(Some("15:00"), 4));
        assert_eq!(room("13").arrival, None);
        // Guests only arrive.
        assert!(!room("11").is_departure);
        assert_eq!(room("11").arrival, arrival(Some("16:00"), 2));
        assert_eq!(room("38").arrival, arrival(None, 4));
    }

    #[test]
    fn a_departure_has_the_time_that_guests_leave() {
        let label = "<i class=\"fa fa-sign-out\"></i> Departure";
        let check_out = |departure: &str| {
            let page = read(&with(label, departure)).unwrap();
            assert_eq!(page.check_totals(), Ok(()));
            let room = page.rooms.iter().find(|room| room.id == "13");
            room.unwrap().check_out.clone()
        };
        assert_eq!(check_out(label), None);
        let with_time = |time: &str| format!("{label} - <i class=\"fa fa-clock-o\"></i>  {time} ");
        assert_eq!(check_out(&with_time("10:30")).as_deref(), Some("10:30"));
        assert_eq!(check_out(&with_time("9:30")).as_deref(), Some("09:30"));
        assert_eq!(check_out(&with_time("soon")), None);
        // The time of the guests who arrive is not the time that others leave.
        let page = read(PAGE).unwrap();
        let olivo = page.rooms.iter().find(|room| room.id == "25").unwrap();
        assert_eq!(olivo.check_out, None);
    }

    #[test]
    fn a_room_has_the_first_arrival_after_the_page_was_opened() {
        let upcoming = |text: &str| {
            let page = read(text).unwrap();
            let room = page.rooms.iter().find(|room| room.id == "13");
            room.unwrap().upcoming.clone()
        };
        let on = |day, guests| {
            Some(Upcoming {
                date: date(2026, Month::December, day),
                guests: Some(guests),
            })
        };
        assert_eq!(upcoming(PAGE), on(23, 6));
        assert_eq!(upcoming(ITALIAN), on(27, 5));
        assert_eq!(upcoming(&PAGE.replace("Arrival: 23/12/2026", "")), None);
    }

    #[test]
    fn a_remark_under_the_name_is_not_part_of_it() {
        let name = PAGE.lines().find(|line| line.trim() == "Casa Canova");
        for remark in [
            "Casa Canova<br><i class=\"fa fa-lock\"></i> Bloccata (Virtuale)",
            "Casa Canova</b><br><b><i class=\"fa fa-lock\"></i> Bloccata (Virtuale)",
        ] {
            let page = read(&PAGE.replace(name.unwrap(), remark)).unwrap();
            let room = page.rooms.iter().find(|room| room.id == "13").unwrap();
            assert_eq!(room.name, "Casa Canova");
        }
    }

    #[test]
    fn other_totals_refuse_the_page() {
        let error = |old: &str, new: &str| read(&with(old, new)).unwrap().check_totals();
        let differ = |rooms, guests| {
            Err(KbError::TotalsDiffer {
                on_page: Totals { rooms, guests },
                read: Totals {
                    rooms: 4,
                    guests: 12,
                },
            })
        };
        let totals = "4 rooms / 12 guests";
        assert_eq!(error(totals, "5 rooms / 12 guests"), differ(5, 12));
        let error = error(totals, "4 rooms / 13 guests");
        assert_eq!(error, differ(4, 13));
        assert_eq!(
            error.unwrap_err().to_string(),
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
            let error = read(&changed).unwrap().check_totals().unwrap_err();
            assert!(matches!(error, KbError::TotalsDiffer { .. }), "{error}");
        }
    }

    #[test]
    fn a_missing_arrival_is_noticed() {
        for (changed, on_page, read) in [
            (PAGE.replace("rowarr", "row-arrival"), Some(5), 0),
            (with("roomrow  rowarr", "roomrow  rowper"), Some(5), 4),
            (
                with("5 rooms / 18 guests", "6 rooms / 18 guests"),
                Some(6),
                5,
            ),
            (with("Total arrivals", "Total check-ins"), None, 5),
        ] {
            let page = self::read(&changed).unwrap();
            assert_eq!(page.check_totals(), Ok(()), "the departures are right");
            let differ = KbError::ArrivalsDiffer { on_page, read };
            assert_eq!(page.check_arrivals(), Err(differ));
        }
        // How many guests arrive says nothing about the marks.
        let page = self::read(&with("5 rooms / 18 guests", "5 rooms / 17 guests")).unwrap();
        assert_eq!(page.check_arrivals(), Ok(()));
    }

    #[test]
    fn a_page_that_is_not_understood_is_refused() {
        let no_date = "it has no date";
        for (changed, reason) in [
            (
                with("value=\"25/12/2026\"", "value=\"24/12/2026\""),
                "it shows another day",
            ),
            (with("value=\"25/12/2026\"", "value=\"soon\""), no_date),
            (PAGE.replace("roomrow", "room-row"), "it has no rooms"),
            (
                with("Total departures", "Total checkouts"),
                "it has no total of departures",
            ),
            (
                with("4 rooms / 12 guests", "many"),
                "it has no total of departures",
            ),
            (
                PAGE.replace("<b>", "<strong>").replace("</b>", "</strong>"),
                "a room has no name",
            ),
            (
                with("id=\"cod_user_13\"", "id=\"cod_user_14\""),
                "a room has two numbers",
            ),
            (
                PAGE.replace("cod_user_", "operator_")
                    .replace("manutenzione", "maintenance_"),
                "a room has no number",
            ),
            (" ".repeat(MAX_BYTES + 1), "it is too big"),
        ] {
            assert_eq!(read(&changed), Err(KbError::PageUnreadable(reason)));
        }
    }

    #[test]
    fn a_page_without_rooms_and_date_is_another_one() {
        for other in [
            "",
            "{\"error\":true}",
            "<html><body>Something else</body></html>",
            "<!DOCTYPE html><html><body><form><input type=\"password\"></form></body>",
            // Krossbooking's own login page: a script makes the form.
            "<!doctype html><html><body><div id=\"app\"></div><script type=\"module\"></script>",
        ] {
            assert_eq!(read(other), Err(KbError::NotTheCleaningPage), "{other}");
        }
    }

    #[test]
    fn the_number_of_a_room_can_be_in_one_place_only() {
        let page = read(&PAGE.replace("cod_user_", "operator_")).unwrap();
        assert_eq!(page.rooms[0].id, "11");
    }
}
