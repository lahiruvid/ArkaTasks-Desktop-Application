//! Reads Krossbooking's two answers about one day, step by step. When a step fails, `Failure`
//! says which one it was and what was known until then.

use serde::Deserialize;
use time::Date;

use crate::krossbooking::{KbError, Totals};
use crate::krossbooking_csv::{header_row, read_list};
use crate::krossbooking_departures::{departures, Departures};
use crate::krossbooking_page::read_page;

/// The answer to one request, as the Krossbooking window saw it. Status 0: no connection.
#[derive(Debug, Default, Deserialize)]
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
            429 | 500..=599 => Err(KbError::Server(self.status)),
            other => Err(KbError::Unexpected(other)),
        }
    }
}

/// Both answers about one day. They count together or not at all.
#[derive(Debug, Deserialize)]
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
    fn at<T>(&self, step: Step, result: Result<T, KbError>) -> Result<T, Failure> {
        result.map_err(|error| Failure {
            step,
            error,
            facts: Box::new(self.clone()),
        })
    }
}

/// Why a day, or a whole sync, has no cleanings.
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

/// The cleanings of a day that was read, and the numbers behind them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayRead {
    pub departures: Departures,
    pub facts: Facts,
}

/// Both answers must be right. One of them alone never counts.
pub fn read_day(reply: &Reply, day: Date) -> Result<DayRead, Failure> {
    let mut facts = Facts {
        csv_status: Some(reply.list.status),
        page_status: Some(reply.page.status),
        ..Facts::default()
    };
    let text = facts.at(Step::CsvDownload, reply.list.text())?;
    facts.csv_header = Some(header_row(text));
    let list = facts.at(Step::CsvRead, read_list(text))?;
    facts.csv_rows = Some(list.rows.len());
    facts.csv_skipped = Some(list.skipped);

    let text = facts.at(Step::PageDownload, reply.page.text())?;
    let page = facts.at(Step::PageRead, read_page(text, day))?;
    facts.page_rooms = Some(page.rooms.len());
    facts.total_on_page = Some(page.total);
    facts.total_read = Some(page.total_read());
    facts.at(Step::TotalsCheck, page.check_totals())?;

    let departures = facts.at(Step::DeparturesMatch, departures(&list, &page, day))?;
    Ok(DayRead { departures, facts })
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
            guests: 7,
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
        let good = || answer(200, LIST);
        for (list, page, step, error) in [
            (
                answer(0, ""),
                answer(0, ""),
                Step::CsvDownload,
                KbError::Unreachable,
            ),
            (
                answer(503, ""),
                answer(200, PAGE),
                Step::CsvDownload,
                KbError::Server(503),
            ),
            (
                answer(200, "<!DOCTYPE html>"),
                answer(200, PAGE),
                Step::CsvRead,
                KbError::LoginExpired,
            ),
            (
                answer(200, &LIST.replace("Camera;", "Zimmer;")),
                answer(200, PAGE),
                Step::CsvRead,
                KbError::OtherColumns,
            ),
            (
                good(),
                answer(403, ""),
                Step::PageDownload,
                KbError::Blocked,
            ),
            (
                good(),
                answer(200, "<p>New page</p>"),
                Step::PageRead,
                KbError::PageUnreadable("it has no date"),
            ),
            (
                good(),
                answer(200, &PAGE.replace("3 camere", "4 camere")),
                Step::TotalsCheck,
                KbError::TotalsDiffer {
                    on_page: Totals {
                        rooms: 4,
                        guests: 7,
                    },
                    read: Totals {
                        rooms: 3,
                        guests: 7,
                    },
                },
            ),
            (
                good(),
                answer(200, &PAGE.replace("Casa Aurora", "Casa Limone")),
                Step::DeparturesMatch,
                KbError::SameName("Casa Limone".into()),
            ),
        ] {
            let failure = failure(list, page);
            assert_eq!((failure.step, failure.error), (step, error));
        }
    }

    #[test]
    fn a_failure_says_what_was_known_until_then() {
        let changed = LIST.replace("Camera;", "Zimmer;");
        let columns = failure(answer(200, &changed), answer(200, PAGE)).facts;
        assert_eq!(columns.csv_header.as_deref(), changed.lines().next());
        assert_eq!((columns.csv_rows, columns.page_rooms), (None, None));

        let blocked = failure(answer(200, LIST), answer(403, "")).facts;
        assert_eq!(
            (blocked.csv_status, blocked.page_status),
            (Some(200), Some(403))
        );
        assert_eq!((blocked.csv_rows, blocked.csv_skipped), (Some(4), Some(0)));

        let totals = PAGE.replace("7 ospiti</p>", "9 ospiti</p>");
        let totals = failure(answer(200, LIST), answer(200, &totals)).facts;
        assert_eq!(totals.total_on_page.unwrap().guests, 9);
        assert_eq!(totals.total_read.unwrap().guests, 7);
    }
}
