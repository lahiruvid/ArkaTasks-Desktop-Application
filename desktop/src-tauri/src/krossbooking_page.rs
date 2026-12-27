//! Reads Krossbooking's cleaning page. It has every room of the hotel and says which ones are
//! left on that day. The page is a website and can change at any time, so it counts only when
//! its day, every room and its own number of departures are understood. A time or a number of
//! guests that is not found does not matter for that: `Shown` and `check_guests` tell about it.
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
/// The little clock in front of a time.
const CLOCK: &str = "i.fa-clock-o";

/// A time in a label. Many hotels do not give any, which is not the same as a time that this app
/// did not find.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Shown {
    /// HH:mm
    At(String),
    NotGiven,
    /// Krossbooking has changed its page.
    NotFound,
}

impl Shown {
    pub fn time(&self) -> Option<&str> {
        match self {
            Self::At(time) => Some(time),
            Self::NotGiven | Self::NotFound => None,
        }
    }
}

/// The guests who arrive on this day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Arrival {
    pub time: Shown,
    /// `None`: not found. Krossbooking always gives it.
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
    /// How many guests leave. `None` in a departure: not found.
    pub guests_leaving: Option<u8>,
    pub check_out: Shown,
    pub arrival: Option<Arrival>,
    pub upcoming: Option<Upcoming>,
}

/// The whole page: every room, and what the page itself counts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleaningPage {
    pub rooms: Vec<Room>,
    /// Its departures.
    pub total: Totals,
    /// Its arrivals, when the page has that line.
    pub arrivals: Option<Totals>,
}

/// `None` when one of the numbers is not known.
fn sum_of(guests: impl Iterator<Item = Option<u8>>) -> Option<usize> {
    guests.map(|n| n.map(usize::from)).sum()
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
            guests: sum_of(self.departures().map(|room| room.guests_leaving)),
        }
    }

    /// Another number than the page's own means that a check-out can be missing.
    pub fn check_departures(&self) -> Result<(), KbError> {
        let (on_page, read) = (self.total.rooms, self.departures().count());
        if read == on_page {
            Ok(())
        } else {
            Err(KbError::DeparturesDiffer { on_page, read })
        }
    }

    /// Other numbers of guests than the page's own: a kind of guest is not known here. A room
    /// without any number is told on its own (`Detail`).
    pub fn check_guests(&self) -> Result<(), KbError> {
        let arriving = self.rooms.iter().filter_map(|room| room.arrival.as_ref());
        let arrivals = Totals {
            rooms: arriving.clone().count(),
            guests: sum_of(arriving.map(|arrival| arrival.guests)),
        };
        // When the rooms differ, `check_arrivals` says so.
        let same_rooms = self.arrivals.filter(|total| total.rooms == arrivals.rooms);
        let of_page = [
            ("leave", Some(self.total), self.total_read()),
            ("arrive", same_rooms, arrivals),
        ];
        for (who, on_page, read) in of_page {
            let on_page = on_page.map(|total| total.guests);
            if read.guests.is_some() && on_page.is_some_and(|guests| guests != read.guests) {
                return Err(KbError::GuestsDiffer {
                    who,
                    on_page: on_page.flatten(),
                    read: read.guests,
                });
            }
        }
        Ok(())
    }

    /// Another number than the page's own means that a room can miss its arrival, and with it
    /// the mark that it is urgent.
    pub fn check_arrivals(&self) -> Result<(), KbError> {
        let arrivals = self.rooms.iter().filter(|room| room.arrival.is_some());
        let (on_page, read) = (self.arrivals.map(|total| total.rooms), arrivals.count());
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
        arrivals: read_total(&page, &ARRIVALS_TITLES),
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
        check_out: shown_time(&leaving, |times| times.into_iter().max()),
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
        time: shown_time(&labels, |times| times.into_iter().next()),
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

/// The time of these labels. `choose`: which one, when there are several.
fn shown_time(labels: &[Selection], choose: impl FnOnce(Vec<String>) -> Option<String>) -> Shown {
    if let Some(time) = choose(labels.iter().filter_map(label_time).collect()) {
        return Shown::At(time);
    }
    if labels.is_empty() || labels.iter().any(has_other_time) {
        Shown::NotFound
    } else {
        Shown::NotGiven
    }
}

/// The time after the little clock, as HH:mm.
fn label_time(label: &Selection) -> Option<String> {
    let text = text_after(label.select(CLOCK).nodes().first()?)?;
    let time = Time::parse(&text, format_description!("[hour padding:none]:[minute]")).ok()?;
    time.format(format_description!("[hour]:[minute]")).ok()
}

/// A label without a time that this app can read has one all the same: `10:00` without the
/// clock, or something else after the clock.
fn has_other_time(label: &Selection) -> bool {
    let is_number = |text: &str| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
    let is_time = |word: &str| {
        word.split_once([':', '.'])
            .is_some_and(|(hour, minute)| is_number(hour) && is_number(minute))
    };
    let clock = label.select(CLOCK);
    let after_clock = clock.nodes().first().and_then(text_after);
    after_clock.is_some_and(|text| !text.is_empty()) || label.text().split_whitespace().any(is_time)
}

/// `Total departures: 4 rooms / 12 guests` or `Totale partenze: 3 camere / 7 ospiti`
fn read_total(page: &Document, titles: &[&str]) -> Option<Totals> {
    let line = page
        .select("p")
        .iter()
        .map(|line| line.text().trim().to_owned())
        .find(|text| titles.iter().any(|title| text.starts_with(title)))?;
    let (_, numbers) = line.split_once(':')?;
    let mut numbers = numbers
        .split('/')
        .map(|text| text.split_whitespace().next()?.parse().ok());
    Some(Totals {
        rooms: numbers.next()??,
        guests: numbers.next().flatten(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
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
                guests: Some(12),
            };
            assert_eq!((page.total, page.total_read()), (total, total));
            assert_eq!(page.check_departures(), Ok(()));
            assert_eq!(page.arrivals.map(|total| total.rooms), Some(5));
            assert_eq!(page.check_guests(), Ok(()));
            assert_eq!(page.check_arrivals(), Ok(()));
        }
    }

    /// Every page in `fixtures`, with its day. A new one there is tested without a change here.
    fn saved_pages() -> Vec<(String, Date, String)> {
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures");
        let pages: Vec<_> = std::fs::read_dir(folder)
            .unwrap()
            .map(|file| file.unwrap().path())
            .filter_map(|path| {
                let name = path.file_name()?.to_str()?;
                let day = name.strip_prefix("cleaning-page-")?.get(..10)?;
                let day = Date::parse(day, format_description!("[year]-[month]-[day]")).unwrap();
                Some((
                    name.to_owned(),
                    day,
                    std::fs::read_to_string(&path).unwrap(),
                ))
            })
            .collect();
        assert!(pages.len() > 10, "{}", pages.len());
        pages
    }

    #[test]
    fn every_saved_page_is_understood_completely() {
        for (name, day, text) in saved_pages() {
            let page = read_page(&text, day).unwrap();
            assert_eq!(page.check_departures(), Ok(()), "{name}");
            assert_eq!(page.check_arrivals(), Ok(()), "{name}");
            // These totals are the page's own.
            assert_eq!(page.check_guests(), Ok(()), "{name}");
            assert!(page.total_read().guests.is_some(), "{name}");
            let arrivals = page.rooms.iter().filter_map(|room| room.arrival.as_ref());
            assert!(arrivals.clone().all(|a| a.guests.is_some()), "{name}");
            assert!(
                arrivals.clone().all(|a| a.time != Shown::NotFound),
                "{name}"
            );
            assert!(
                page.departures().all(|r| r.check_out != Shown::NotFound),
                "{name}"
            );
            let rooms = page.rooms.len();
            let ids: HashSet<_> = page.rooms.iter().map(|room| &room.id).collect();
            let names: HashSet<_> = page.rooms.iter().map(|room| &room.name).collect();
            assert_eq!((ids.len(), names.len()), (rooms, rooms), "{name}");
        }
    }

    /// True when a changed page gives other cleanings than before, and nobody is told.
    fn is_wrong_in_silence(changed: &str, day: Date, departures: &[Room]) -> bool {
        read_page(changed, day).is_ok_and(|page| {
            page.check_departures().is_ok() && !page.departures().eq(departures.iter())
        })
    }

    #[test]
    fn a_page_that_ends_too_early_is_noticed() {
        for (name, day, text) in saved_pages() {
            let page = read_page(&text, day).unwrap();
            let departures: Vec<_> = page.departures().cloned().collect();
            for end in (0..text.len()).step_by(997) {
                let start_of_page = text.get(..end).unwrap_or_default();
                assert!(
                    !is_wrong_in_silence(start_of_page, day, &departures),
                    "{name} until {end}"
                );
            }
        }
    }

    #[test]
    fn a_departure_that_is_lost_is_noticed() {
        for (name, day, text) in saved_pages() {
            let page = read_page(&text, day).unwrap();
            let departures: Vec<_> = page.departures().cloned().collect();
            for (at, _) in text.match_indices("rowdep") {
                let (before, after) = text.split_at(at);
                let changed = format!("{before}rowper{}", &after["rowdep".len()..]);
                assert!(
                    !is_wrong_in_silence(&changed, day, &departures),
                    "{name} at {at}"
                );
            }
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
            assert_eq!(page.check_departures(), Ok(()));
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
        assert_eq!(page.check_departures(), Ok(()));
        assert_eq!(page.check_arrivals(), Ok(()));
        let check_outs = page.departures().map(|room| room.check_out.time());
        assert_eq!(
            check_outs.collect::<Vec<_>>(),
            [Some("10:00"), Some("09:00"), Some("10:00")]
        );
        let arrivals = page.rooms.iter().filter_map(|room| room.arrival.clone());
        let expected = Arrival {
            time: Shown::At("15:00".into()),
            guests: Some(2),
        };
        assert_eq!(arrivals.collect::<Vec<_>>(), [expected]);
    }

    #[test]
    fn adults_and_children_are_all_guests() {
        let leaving = |tooltip: &str, people: &str| {
            let one_adult = "10:00 <i class=\"fa fa-male\"></i> 1 ";
            let text = ADULTS
                .replace("title=\"1 Adults<br>", &format!("title=\"{tooltip}"))
                .replace(one_adult, &format!("10:00 {people} "));
            let page = read_page(&text, date(2026, Month::December, 27)).unwrap();
            let guests = page.departures().next().unwrap().guests_leaving;
            guests
        };
        let icons = "<i class=\"fa fa-male\"></i> 1 <i class=\"fa fa-child\"></i> 2";
        let new_icon = "<i class=\"fa fa-male\"></i> 1 <i class=\"fa fa-new\"></i> 2";
        for (tooltip, people) in [
            ("1 Adults<br>\n2 Children<br>", icons),
            // The tooltip has everyone, also when an icon is not known.
            ("1 Adulti<br>\r\n2 Bambini<br>", new_icon),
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
                time: time.map_or(Shown::NotGiven, |time| Shown::At(time.into())),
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
            assert_eq!(page.check_departures(), Ok(()));
            let room = page.rooms.iter().find(|room| room.id == "13");
            room.unwrap().check_out.clone()
        };
        assert_eq!(check_out(label), Shown::NotGiven);
        let with_time = |time: &str| format!("{label} - <i class=\"fa fa-clock-o\"></i>  {time} ");
        assert_eq!(check_out(&with_time("10:30")).time(), Some("10:30"));
        assert_eq!(check_out(&with_time("9:30")).time(), Some("09:30"));
        assert_eq!(check_out(&with_time("")), Shown::NotGiven);
        // There is a time, and this app cannot read it.
        for changed in [
            with_time("soon"),
            with_time("<b>10:30</b>"),
            with_time("10:30").replace("fa-clock-o", "fa-clock"),
            label.replace("fa-sign-out", "fa-leave"),
        ] {
            assert_eq!(check_out(&changed), Shown::NotFound, "{changed}");
        }
        // The time of the guests who arrive is not the time that others leave.
        let page = read(PAGE).unwrap();
        let olivo = page.rooms.iter().find(|room| room.id == "25").unwrap();
        assert_eq!(olivo.check_out, Shown::NotGiven);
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
    fn another_number_of_departures_refuses_the_page() {
        let other = |new: &str| {
            let page = read(&with("4 rooms / 12 guests", new)).unwrap();
            page.check_departures()
        };
        for changed in ["5 rooms / 12 guests", "5 rooms"] {
            let differ = KbError::DeparturesDiffer {
                on_page: 5,
                read: 4,
            };
            let message = "Krossbooking's page says 5 check-outs, but ArkaTasks read 4.";
            assert_eq!(differ.to_string(), message);
            assert_eq!(other(changed), Err(differ));
        }
        for changed in ["4 rooms / 13 guests", "4 rooms / many", "4 rooms"] {
            assert_eq!(other(changed), Ok(()));
        }
    }

    #[test]
    fn another_number_of_guests_is_noticed() {
        let error = |old: &str, new: &str| read(&with(old, new)).unwrap().check_guests();
        let differ = |who, on_page, read| {
            let read = Some(read);
            Err(KbError::GuestsDiffer { who, on_page, read })
        };
        let leaving = "4 rooms / 12 guests";
        assert_eq!(
            error(leaving, "4 rooms / 13 guests"),
            differ("leave", Some(13), 12)
        );
        assert_eq!(error(leaving, "4 rooms"), differ("leave", None, 12));
        let arriving = "5 rooms / 18 guests";
        assert_eq!(
            error(arriving, "5 rooms / 17 guests"),
            differ("arrive", Some(17), 18)
        );
        // Here the arrivals themselves are wrong, and that has its own check.
        assert_eq!(error(arriving, "6 rooms / 20 guests"), Ok(()));
    }

    #[test]
    fn a_renamed_row_refuses_the_page_and_a_renamed_icon_does_not() {
        for changed in [
            PAGE.replace("rowdep", "row-departure"),
            with("roomrow  rowdep", "roomrow  rowper"),
        ] {
            let error = read(&changed).unwrap().check_departures().unwrap_err();
            assert!(matches!(error, KbError::DeparturesDiffer { .. }), "{error}");
        }
        for icon in ["fa-sign-out", "fa-user"] {
            let page = read(&PAGE.replace(icon, "fa-new")).unwrap();
            assert_eq!(page.check_departures(), Ok(()));
            assert!(page.departures().all(|room| room.guests_leaving.is_none()));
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
            assert_eq!(page.check_departures(), Ok(()), "the departures are right");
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
