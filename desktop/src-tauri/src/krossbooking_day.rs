//! Reads Krossbooking's two answers about one day, step by step. When a step fails, `Failure`
//! says which one it was and what was known until then.
//!
//! The cleaning page decides: without it there are no cleanings. The list (CSV) only adds
//! details, so a day is also good without it. All check-outs must be there. A number of guests or
//! a time that is missing is only told.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use time::Date;

use crate::krossbooking::{KbError, Totals};
use crate::krossbooking_csv::{header_row, read_list, CleaningList};
use crate::krossbooking_departures::{departures, Departures, Detail};
use crate::krossbooking_page::read_page;

/// The answer to one request, as the Krossbooking window saw it. Status 0: no connection.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct Answer {
    pub status: u16,
    pub text: String,
}

impl Answer {
    fn text(&self) -> Result<&str, KbError> {
        match self.status {
            200 => Ok(&self.text),
            0 => Err(KbError::Unreachable),
            401 => Err(KbError::LoginExpired),
            403 => Err(KbError::Blocked),
            408 => Err(KbError::Timeout),
            429 | 500..=599 => Err(KbError::Server(self.status)),
            other => Err(KbError::Unexpected(other)),
        }
    }
}

/// Both answers about one day.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Reply {
    /// yyyy-MM-dd
    pub day: String,
    pub list: Answer,
    pub page: Answer,
}

/// The steps of a sync, by the names they have in Sentry. The last one, saving the jobs, is done
/// by the web view (`krossbooking-sync.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    LoginWindow,
    CsvDownload,
    CsvRead,
    PageDownload,
    PageRead,
    TotalsCheck,
    ArrivalsCheck,
    GuestsCheck,
    DeparturesMatch,
}

impl Step {
    pub fn name(self) -> &'static str {
        match self {
            Self::LoginWindow => "login-window",
            Self::CsvDownload => "csv-download",
            Self::CsvRead => "csv-read",
            Self::PageDownload => "page-download",
            Self::PageRead => "page-read",
            Self::TotalsCheck => "totals-check",
            Self::ArrivalsCheck => "arrivals-check",
            Self::GuestsCheck => "guests-check",
            Self::DeparturesMatch => "departures-match",
        }
    }
}

/// What is known about a day. It goes to the log and to Sentry, so it has numbers and column
/// titles only, never a row of the list.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Facts {
    pub csv_status: Option<u16>,
    pub csv_header: Option<String>,
    pub csv_rows: Option<usize>,
    pub csv_skipped: Option<usize>,
    pub page_status: Option<u16>,
    pub page_rooms: Option<usize>,
    pub total_on_page: Option<Totals>,
    pub total_read: Option<Totals>,
}

impl Facts {
    fn failure(&self, step: Step, error: KbError) -> Failure {
        Failure {
            step,
            error,
            facts: Box::new(self.clone()),
        }
    }

    fn at<T>(&self, step: Step, result: Result<T, KbError>) -> Result<T, Failure> {
        result.map_err(|error| self.failure(step, error))
    }
}

/// Why a day, or a whole sync, has no cleanings, or what is missing next to them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub step: Step,
    pub error: KbError,
    pub facts: Box<Facts>,
}

impl Failure {
    /// Nothing usable came out of the window.
    pub fn of_window(error: KbError) -> Self {
        Self {
            step: Step::LoginWindow,
            error,
            facts: Box::default(),
        }
    }
}

/// What the owner is told about a day whose cleanings are there.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Warning {
    /// New places have no address, beds and notes yet.
    CsvFailed,
    /// A same-day check-in can miss its mark.
    ArrivalsDiffer,
    /// A number of guests can be wrong.
    GuestsDiffer,
}

/// The cleanings of a day that was read, and the numbers behind them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayRead {
    pub departures: Departures,
    /// What went wrong next to the cleanings. They are right all the same.
    pub problems: Vec<Failure>,
    pub facts: Facts,
}

impl DayRead {
    pub fn warnings(&self) -> Vec<Warning> {
        let warning = |problem: &Failure| match problem.error {
            KbError::ArrivalsDiffer { .. } => Some(Warning::ArrivalsDiffer),
            KbError::GuestsDiffer { .. } => Some(Warning::GuestsDiffer),
            // Each cleaning says which of its details were not found.
            KbError::DetailsNotFound(_) => None,
            _ => Some(Warning::CsvFailed),
        };
        self.problems.iter().filter_map(warning).collect()
    }
}

pub fn read_day(reply: &Reply, day: Date) -> Result<DayRead, Failure> {
    let mut facts = Facts {
        csv_status: Some(reply.list.status),
        page_status: Some(reply.page.status),
        ..Facts::default()
    };
    let list = read_details(&reply.list, &mut facts);

    let text = facts.at(Step::PageDownload, reply.page.text())?;
    let page = read_page(text, day).map_err(|error| without_login(error, &list));
    let page = facts.at(Step::PageRead, page)?;
    facts.page_rooms = Some(page.rooms.len());
    facts.total_on_page = Some(page.total);
    facts.total_read = Some(page.total_read());
    facts.at(Step::TotalsCheck, page.check_departures())?;

    // From here on the cleanings are known, and every other problem is only told.
    let mut problems = Vec::new();
    let list = list.unwrap_or_else(|(step, error)| {
        problems.push(facts.failure(step, error));
        CleaningList::default()
    });
    problems.extend(facts.at(Step::ArrivalsCheck, page.check_arrivals()).err());
    problems.extend(facts.at(Step::GuestsCheck, page.check_guests()).err());
    let departures = facts.at(Step::DeparturesMatch, departures(&list, &page, day))?;
    problems.extend(facts.at(Step::PageRead, all_found(&departures)).err());
    Ok(DayRead {
        departures,
        problems,
        facts,
    })
}

/// Names what was not found, once, for the log.
fn all_found(departures: &Departures) -> Result<(), KbError> {
    let missing: BTreeSet<Detail> = departures
        .rows
        .iter()
        .flat_map(|departure| departure.unread.iter().copied())
        .collect();
    if missing.is_empty() {
        return Ok(());
    }
    let names: Vec<_> = missing.into_iter().map(Detail::name).collect();
    Err(KbError::DetailsNotFound(names.join(", ")))
}

/// Without a login Krossbooking answers everything with its login page. The list shows whether
/// the owner is logged in: only then it is there, even when its columns are new.
fn without_login(error: KbError, list: &Result<CleaningList, (Step, KbError)>) -> KbError {
    match (error, list) {
        (KbError::NotTheCleaningPage, Err((_, reason))) if *reason != KbError::OtherColumns => {
            KbError::LoginExpired
        }
        (error, _) => error,
    }
}

/// The list (CSV), or the step at which it failed.
fn read_details(answer: &Answer, facts: &mut Facts) -> Result<CleaningList, (Step, KbError)> {
    let text = answer.text().map_err(|error| (Step::CsvDownload, error))?;
    facts.csv_header = Some(header_row(text));
    let list = read_list(text).map_err(|error| (Step::CsvRead, error))?;
    facts.csv_rows = Some(list.rows.len());
    facts.csv_skipped = Some(list.skipped);
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::Month;

    /// What Krossbooking sent for 24/12/2026 to a window in Italian, with invented names.
    const LIST: &str = include_str!("../fixtures/cleaning-list-2026-12-24-it.csv");
    const PAGE: &str = include_str!("../fixtures/cleaning-page-2026-12-24-it.html");

    fn day() -> Date {
        Date::from_calendar_date(2026, Month::December, 24).unwrap()
    }

    fn answer(status: u16, text: &str) -> Answer {
        let text = text.into();
        Answer { status, text }
    }

    fn reply(list: Answer, page: Answer) -> Reply {
        let day = "2026-12-24".into();
        Reply { day, list, page }
    }

    fn failure(list: Answer, page: Answer) -> Failure {
        read_day(&reply(list, page), day()).unwrap_err()
    }

    #[test]
    fn a_day_in_italian_has_its_jobs_and_details() {
        let read = read_day(&reply(answer(200, LIST), answer(200, PAGE)), day()).unwrap();
        let jobs = read
            .departures
            .rows
            .iter()
            .map(|d| {
                let check_in = d.row.check_in.as_ref().map(|c| c.date.as_str());
                (d.room_id.as_str(), d.same_day, check_in, d.row.guests)
            })
            .collect::<Vec<_>>();
        assert_eq!(
            jobs,
            [
                ("23", true, Some("2026-12-24"), Some(4)),
                ("37", true, Some("2026-12-24"), Some(1)),
                ("29", false, Some("2026-12-27"), Some(3)),
            ]
        );
        assert!(read.departures.rows.iter().all(|d| d.is_listed));
        assert!(read.departures.not_found.is_empty());
        let total = Totals {
            rooms: 3,
            guests: Some(7),
        };
        assert_eq!(
            read.facts,
            Facts {
                csv_status: Some(200),
                csv_header: Some(LIST.lines().next().unwrap().into()),
                csv_rows: Some(4),
                csv_skipped: Some(0),
                page_status: Some(200),
                page_rooms: Some(28),
                total_on_page: Some(total),
                total_read: Some(total),
            }
        );
    }

    #[test]
    fn every_failure_says_its_step() {
        for (page, step, error) in [
            (answer(0, ""), Step::PageDownload, KbError::Unreachable),
            (answer(403, ""), Step::PageDownload, KbError::Blocked),
            (answer(408, ""), Step::PageDownload, KbError::Timeout),
            (
                answer(200, &PAGE.replace("id=\"date\"", "id=\"day\"")),
                Step::PageRead,
                KbError::PageUnreadable("it has no date"),
            ),
            (
                answer(200, &PAGE.replace("3 camere", "4 camere")),
                Step::TotalsCheck,
                KbError::DeparturesDiffer {
                    on_page: 4,
                    read: 3,
                },
            ),
            (
                answer(200, &PAGE.replace("Casa Aurora", "Casa Limone")),
                Step::DeparturesMatch,
                KbError::SameName("Casa Limone".into()),
            ),
        ] {
            // The list alone never counts, and without it the page fails in the same way.
            for list in [answer(200, LIST), answer(0, "")] {
                let failure = failure(list, page.clone());
                assert_eq!((failure.step, &failure.error), (step, &error));
            }
        }
    }

    #[test]
    fn another_page_means_log_in_again_unless_the_list_is_there() {
        let login = "<!doctype html><html><body><div id=\"app\"></div></body></html>";
        for (list, error) in [
            (answer(200, login), KbError::LoginExpired),
            (answer(403, ""), KbError::LoginExpired),
            // A slow connection says nothing, but the page does.
            (answer(408, ""), KbError::LoginExpired),
            (answer(200, LIST), KbError::NotTheCleaningPage),
            (answer(200, "Zimmer;Adresse"), KbError::NotTheCleaningPage),
        ] {
            let failure = failure(list, answer(200, login));
            assert_eq!((failure.step, &failure.error), (Step::PageRead, &error));
        }
    }

    #[test]
    fn a_problem_of_the_list_does_not_stop_the_day() {
        let good = read_day(&reply(answer(200, LIST), answer(200, PAGE)), day()).unwrap();
        for (list, step, error) in [
            (answer(0, ""), Step::CsvDownload, KbError::Unreachable),
            (answer(408, ""), Step::CsvDownload, KbError::Timeout),
            (answer(503, ""), Step::CsvDownload, KbError::Server(503)),
            (
                answer(200, "<!DOCTYPE html>"),
                Step::CsvRead,
                KbError::LoginExpired,
            ),
            (
                answer(200, &LIST.replace("Camera;", "Zimmer;")),
                Step::CsvRead,
                KbError::OtherColumns,
            ),
        ] {
            let read = read_day(&reply(list, answer(200, PAGE)), day()).unwrap();
            assert_eq!(read.warnings(), [Warning::CsvFailed]);
            let [problem] = read.problems.as_slice() else {
                panic!("{:?}", read.problems);
            };
            assert_eq!((problem.step, &problem.error), (step, &error));
            assert_eq!(problem.facts.page_rooms, Some(28), "all that is known");
            let jobs = |read: &DayRead| {
                read.departures
                    .rows
                    .iter()
                    .map(|d| (d.room_id.clone(), d.row.name.clone(), d.same_day))
                    .collect::<Vec<_>>()
            };
            assert_eq!(jobs(&read), jobs(&good));
            assert!(read.departures.rows.iter().all(|d| !d.is_listed));
        }
    }

    #[test]
    fn a_missing_arrival_is_a_warning() {
        let page = PAGE.replace("rowarr", "row-arrival");
        let read = read_day(&reply(answer(200, LIST), answer(200, &page)), day()).unwrap();
        assert_eq!(read.warnings(), [Warning::ArrivalsDiffer]);
        assert_eq!(read.departures.rows.len(), 3);

        let read = read_day(&reply(answer(503, ""), answer(200, &page)), day()).unwrap();
        let both = [Warning::CsvFailed, Warning::ArrivalsDiffer];
        assert_eq!(read.warnings(), both);
    }

    /// The cleanings of a changed page, its warnings, and what each cleaning misses.
    fn with_page(changed: &str) -> (Vec<Warning>, Vec<Vec<Detail>>) {
        assert_ne!(changed, PAGE);
        let read = read_day(&reply(answer(503, ""), answer(200, changed)), day()).unwrap();
        let rooms = read.departures.rows.iter().map(|d| d.room_id.as_str());
        assert_eq!(rooms.collect::<Vec<_>>(), ["23", "37", "29"]);
        let mut warnings = read.warnings();
        assert_eq!(warnings.remove(0), Warning::CsvFailed);
        let unread = read.departures.rows.into_iter().map(|d| d.unread);
        (warnings, unread.collect())
    }

    #[test]
    fn a_number_or_time_that_is_not_found_does_not_stop_the_check_outs() {
        use Detail::{CheckIn, CheckOut, GuestsArriving, GuestsLeaving};
        // Another icon for guests, as in the hotel that no version could read until now.
        let (warnings, unread) = with_page(&PAGE.replace("fa-user", "fa-person"));
        assert_eq!(warnings, []);
        let turnover = vec![GuestsLeaving, GuestsArriving];
        assert_eq!(unread, [turnover.clone(), turnover, vec![GuestsLeaving]]);

        // Every label has another icon, so nothing in it can be found.
        let changed = PAGE.replace("fa-sign-", "fa-door-");
        let (warnings, unread) = with_page(&changed);
        assert_eq!(warnings, []);
        let turnover = vec![GuestsLeaving, CheckOut, CheckIn, GuestsArriving];
        assert_eq!(
            unread,
            [turnover.clone(), turnover, vec![GuestsLeaving, CheckOut]]
        );
    }

    #[test]
    fn a_wrong_number_of_guests_is_a_warning() {
        for changed in [
            PAGE.replace("7 ospiti</p>", "9 ospiti</p>"),
            PAGE.replace("3 camere / 7 ospiti", "3 camere"),
            PAGE.replace("15 ospiti</p>", "16 ospiti</p>"),
        ] {
            let (warnings, unread) = with_page(&changed);
            assert_eq!(warnings, [Warning::GuestsDiffer]);
            assert!(unread.iter().all(Vec::is_empty));
        }
    }

    #[test]
    fn a_failure_says_what_was_known_until_then() {
        let changed = LIST.replace("Camera;", "Zimmer;");
        let columns = failure(answer(200, &changed), answer(403, "")).facts;
        assert_eq!(columns.csv_header.as_deref(), changed.lines().next());
        assert_eq!((columns.csv_rows, columns.page_rooms), (None, None));

        let blocked = failure(answer(200, LIST), answer(403, "")).facts;
        assert_eq!(
            (blocked.csv_status, blocked.page_status),
            (Some(200), Some(403))
        );
        assert_eq!((blocked.csv_rows, blocked.csv_skipped), (Some(4), Some(0)));

        let totals = PAGE.replace("3 camere / 7 ospiti", "4 camere / 9 ospiti");
        let totals = failure(answer(200, LIST), answer(200, &totals)).facts;
        let totals = [totals.total_on_page, totals.total_read].map(|total| {
            let total = total.unwrap();
            (total.rooms, total.guests)
        });
        assert_eq!(totals, [(4, Some(9)), (3, Some(7))]);
    }
}
