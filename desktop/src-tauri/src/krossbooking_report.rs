//! Tells the log file and Sentry how every sync went: a line when it starts, one for each day
//! and one at the end, and an issue for every step that failed. They have numbers and column
//! titles, never a row of the list or a guest.

use std::time::Instant;

use time::Date;

use crate::krossbooking::{iso_day, KbError};
use crate::krossbooking_day::{DayRead, Failure, Step};
use crate::krossbooking_window::{DayCleanings, Mode};

/// One sync of one account.
pub struct SyncReport {
    account: String,
    /// All days of this sync, for a failure that is not about one of them.
    days: String,
    started: Instant,
}

impl SyncReport {
    pub fn start(account: &str, days: &[Date], mode: Mode) -> Self {
        let days = days.iter().copied().map(iso_day).collect::<Vec<_>>();
        let report = Self {
            account: account.to_owned(),
            days: days.join(", "),
            started: Instant::now(),
        };
        tracing::info!(
            account,
            days = report.days,
            login = mode == Mode::Connect,
            "sync started"
        );
        report
    }

    pub fn end(self, result: &Result<Vec<DayCleanings>, KbError>) {
        let days = match result {
            Ok(days) => days.as_slice(),
            Err(error) => {
                self.failed(&self.days, &Failure::of_window(error.clone()));
                &[]
            }
        };
        for DayCleanings { day, cleanings } in days {
            match cleanings {
                Ok(read) => self.read(day, read),
                Err(failure) => self.failed(day, failure),
            }
        }
        let good = days.iter().filter(|day| day.cleanings.is_ok()).count();
        let cleanings = |read: &DayRead| read.departures.rows.len();
        tracing::info!(
            account = self.account,
            result = match good {
                0 => "failed",
                n if n == days.len() => "ok",
                _ => "partly failed",
            },
            days = good,
            cleanings = days
                .iter()
                .flat_map(|day| &day.cleanings)
                .map(cleanings)
                .sum::<usize>(),
            took_ms = u64::try_from(self.started.elapsed().as_millis()).ok(),
            "sync ended"
        );
    }

    fn read(&self, day: &str, DayRead { departures, facts }: &DayRead) {
        let rows = &departures.rows;
        tracing::info!(
            account = self.account,
            day,
            cleanings = rows.len(),
            turnovers = rows.iter().filter(|row| row.same_day).count(),
            not_in_csv = rows.iter().filter(|row| !row.is_listed).count(),
            csv_rows = facts.csv_rows,
            csv_skipped = facts.csv_skipped,
            page_rooms = facts.page_rooms,
            "cleanings read"
        );
        // The jobs are right without these, but the owner is told, so the log has to say why.
        if departures.skipped > 0 {
            tracing::error!(
                tags.step = Step::CsvRead.name(),
                tags.account = self.account,
                tags.day = day,
                csv_header = facts.csv_header,
                csv_rows = facts.csv_rows,
                csv_skipped = facts.csv_skipped,
                "Krossbooking: CSV rows not readable"
            );
        }
        if !departures.not_found.is_empty() {
            tracing::error!(
                tags.step = Step::DeparturesMatch.name(),
                tags.account = self.account,
                tags.day = day,
                rooms = departures.not_found.join(", "),
                csv_rows = facts.csv_rows,
                page_rooms = facts.page_rooms,
                "Krossbooking: CSV rooms not on the cleaning page"
            );
        }
    }

    fn failed(&self, day: &str, Failure { step, error, facts }: &Failure) {
        tracing::error!(
            tags.step = step.name(),
            tags.account = self.account,
            tags.day = day,
            error = ?error,
            shown = %error,
            csv_status = facts.csv_status,
            csv_header = facts.csv_header,
            csv_rows = facts.csv_rows,
            csv_skipped = facts.csv_skipped,
            page_status = facts.page_status,
            page_rooms = facts.page_rooms,
            departures_on_page = facts.total_on_page.map(|total| total.rooms),
            departures_read = facts.total_read.map(|total| total.rooms),
            guests_on_page = facts.total_on_page.map(|total| total.guests),
            guests_read = facts.total_read.map(|total| total.guests),
            "{}",
            error.title()
        );
    }
}
