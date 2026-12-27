//! Tells the log file and Sentry how every sync went: a line when it starts, one for each day
//! and one at the end, and an issue for every step that failed. They have numbers and column
//! titles, never a row of the list or a guest.

use std::time::Instant;

use serde::Deserialize;
use time::Date;

use crate::krossbooking::{iso_day, KbError};
use crate::krossbooking_day::{DayRead, Failure, Step};
use crate::krossbooking_window::{DayCleanings, Mode};
use crate::telemetry::scrub;

/// The last step of a sync. The web view does it (`krossbooking-sync.ts`).
const SAVE_JOBS: &str = "save-jobs";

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
        for DayCleanings { day, cleanings, .. } in days {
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

    fn read(&self, day: &str, read: &DayRead) {
        let DayRead {
            departures,
            problems,
            facts,
        } = read;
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
        for problem in problems {
            self.failed(day, problem);
        }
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
            guests_on_page = facts.total_on_page.and_then(|total| total.guests),
            guests_read = facts.total_read.and_then(|total| total.guests),
            "{}",
            error.title()
        );
    }
}

/// What the web view has changed in the owner's places and jobs.
#[derive(Debug, Deserialize)]
pub struct SavedJobs {
    new_places: u32,
    added: u32,
    changed: u32,
    /// Jobs that Krossbooking took off its list.
    removed: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SaveOutcome {
    Ok(SavedJobs),
    Error(String),
}

pub fn saved(account: &str, days: &[String], outcome: &SaveOutcome) {
    let day = days.join(", ");
    match outcome {
        SaveOutcome::Ok(jobs) => tracing::info!(
            account,
            day,
            new_places = jobs.new_places,
            added = jobs.added,
            changed = jobs.changed,
            removed = jobs.removed,
            "jobs saved"
        ),
        SaveOutcome::Error(error) => tracing::error!(
            tags.step = SAVE_JOBS,
            tags.account = account,
            tags.day = day,
            error = scrub(error),
            "Krossbooking: jobs not saved"
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::krossbooking_day::{read_day, Answer, Reply};
    use crate::telemetry::testing::{attribute, fact, sent, tag, title, Sent};
    use serde_json::{json, Value};
    use time::Month;

    const DAY: &str = "2026-12-24";
    const LIST: &str = include_str!("../fixtures/cleaning-list-2026-12-24-it.csv");
    const PAGE: &str = include_str!("../fixtures/cleaning-page-2026-12-24-it.html");

    fn dates() -> [Date; 2] {
        [24, 25].map(|day| Date::from_calendar_date(2026, Month::December, day).unwrap())
    }

    /// A day as it comes out of the window with these two answers.
    fn day(list: (u16, &str), page: (u16, &str)) -> DayCleanings {
        let answer = |(status, text): (u16, &str)| Answer {
            status,
            text: text.into(),
        };
        let reply = Reply {
            day: DAY.into(),
            list: answer(list),
            page: answer(page),
        };
        DayCleanings {
            day: DAY.into(),
            cleanings: read_day(&reply, dates()[0]),
        }
    }

    fn report(result: Result<Vec<DayCleanings>, KbError>) -> Sent {
        sent(|| SyncReport::start("City centre", &dates(), Mode::Background).end(&result))
    }

    /// The fields of all logs with this text.
    fn logs(sent: &Sent, body: &str, fields: &[&str]) -> Vec<Vec<Value>> {
        sent.logs
            .iter()
            .filter(|log| log.body == body)
            .map(|log| fields.iter().map(|name| attribute(log, name)).collect())
            .collect()
    }

    #[test]
    fn every_failed_step_is_one_issue_with_its_tags() {
        let german = LIST.replace("Camera;", "Zimmer;");
        let wrong_total = PAGE.replace("3 camere", "4 camere");
        let wrong_guests = PAGE.replace("7 ospiti</p>", "9 ospiti</p>");
        let other_icon = PAGE.replace("fa-user", "fa-person");
        let twice = PAGE.replace("Casa Aurora", "Casa Limone");
        let no_arrivals = PAGE.replace("rowarr", "row-in");
        for (list, page, step, expected) in [
            (
                (0, ""),
                (0, ""),
                "page-download",
                "Krossbooking: no connection",
            ),
            (
                (403, ""),
                (200, PAGE),
                "csv-download",
                "Krossbooking: access refused",
            ),
            (
                (200, "<html>"),
                (200, PAGE),
                "csv-read",
                "Krossbooking: login expired",
            ),
            (
                (200, german.as_str()),
                (200, PAGE),
                "csv-read",
                "Krossbooking: CSV columns not valid",
            ),
            (
                (200, LIST),
                (500, ""),
                "page-download",
                "Krossbooking: server error",
            ),
            (
                (200, LIST),
                (200, no_arrivals.as_str()),
                "arrivals-check",
                "Krossbooking: arrivals of the cleaning page differ",
            ),
            (
                (200, LIST),
                (200, "<p>New</p>"),
                "page-read",
                "Krossbooking: another page instead of the cleanings",
            ),
            (
                (200, LIST),
                (200, wrong_total.as_str()),
                "totals-check",
                "Krossbooking: departures of the cleaning page differ",
            ),
            (
                (200, LIST),
                (200, wrong_guests.as_str()),
                "guests-check",
                "Krossbooking: guests of the cleaning page differ",
            ),
            (
                (200, LIST),
                (200, other_icon.as_str()),
                "page-read",
                "Krossbooking: details of the cleaning page not found",
            ),
            (
                (200, LIST),
                (200, twice.as_str()),
                "departures-match",
                "Krossbooking: two rooms with one name",
            ),
        ] {
            let Sent { issues, .. } = report(Ok(vec![day(list, page)]));
            let [issue] = issues.as_slice() else {
                panic!("{step}: {issues:?}");
            };
            assert_eq!(
                (title(issue), tag(issue, "step")),
                (expected, step),
                "{issue:?}"
            );
            assert_eq!(tag(issue, "account"), "City centre");
            assert_eq!(tag(issue, "day"), DAY);
        }
    }

    #[test]
    fn a_window_without_any_answer_is_one_issue_for_the_whole_sync() {
        for (error, expected) in [
            (
                KbError::WindowFailed,
                "Krossbooking: login window did not open",
            ),
            (
                KbError::WindowClosed,
                "Krossbooking: login window closed too early",
            ),
            (KbError::Timeout, "Krossbooking: no answer in time"),
        ] {
            let sent = report(Err(error));
            let [issue] = sent.issues.as_slice() else {
                panic!("{:?}", sent.issues);
            };
            assert_eq!(title(issue), expected);
            assert_eq!(tag(issue, "step"), "login-window");
            assert_eq!(tag(issue, "account"), "City centre");
            assert_eq!(tag(issue, "day"), "2026-12-24, 2026-12-25");
            let ended = logs(&sent, "sync ended", &["result", "cleanings"]);
            assert_eq!(ended, [[json!("failed"), json!(0)]]);
        }
    }

    #[test]
    fn an_issue_says_all_that_is_known() {
        let german = LIST.replace("Camera;", "Zimmer;");
        let wrong_total = PAGE.replace("7 ospiti</p>", "9 ospiti</p>");
        let Sent { issues, .. } = report(Ok(vec![
            day((200, &german), (200, PAGE)),
            day((200, LIST), (200, &wrong_total)),
            day((200, LIST), (502, "")),
        ]));
        let [columns, totals, server] = issues.as_slice() else {
            panic!("{issues:?}");
        };
        assert_eq!(fact(columns, "error"), "OtherColumns");
        let header = fact(columns, "csv_header");
        assert_eq!(header.as_str(), german.lines().next());
        assert_eq!(
            tag(columns, "app_version"),
            "",
            "the scope of the app adds it"
        );

        let numbers = |names: &[&str]| -> Vec<Value> {
            names.iter().map(|name| fact(totals, name)).collect()
        };
        assert_eq!(
            numbers(&["csv_status", "csv_rows", "csv_skipped", "page_rooms"]),
            [200, 4, 0, 28]
        );
        assert_eq!(numbers(&["departures_on_page", "departures_read"]), [3, 3]);
        assert_eq!(numbers(&["guests_on_page", "guests_read"]), [9, 7]);

        assert_eq!(fact(server, "error"), "Server(502)");
        assert_eq!(fact(server, "page_status"), 502);
        assert_eq!(fact(server, "page_rooms"), Value::Null);
    }

    #[test]
    fn a_good_sync_has_logs_with_its_numbers_and_no_issue() {
        let mut second = day((200, LIST), (200, PAGE));
        second.day = "2026-12-25".into();
        second.cleanings = Err(Failure::of_window(KbError::Timeout));
        for (days, result, issues) in [
            (vec![day((200, LIST), (200, PAGE))], "ok", 0),
            (
                vec![day((200, LIST), (200, PAGE)), second],
                "partly failed",
                1,
            ),
        ] {
            let sent = report(Ok(days));
            assert_eq!(sent.issues.len(), issues);
            assert_eq!(
                logs(&sent, "sync started", &["account", "days", "login"]),
                [[
                    json!("City centre"),
                    json!("2026-12-24, 2026-12-25"),
                    json!(false)
                ]]
            );
            let read = ["day", "cleanings", "turnovers", "not_in_csv", "csv_rows"];
            assert_eq!(
                logs(&sent, "cleanings read", &read),
                [[json!(DAY), json!(3), json!(2), json!(0), json!(4)]]
            );
            let ended = logs(&sent, "sync ended", &["result", "cleanings", "took_ms"]);
            assert_eq!(ended.len(), 1);
            assert_eq!(ended[0][..2], [json!(result), json!(3)]);
            assert!(ended[0][2].is_u64());
        }
    }

    #[test]
    fn rows_and_rooms_that_got_no_job_are_issues_too() {
        let list = format!("{LIST}wrong;row\n9;;Casa Nuova;Via Prova 9;;;;;\n");
        let sent = report(Ok(vec![day((200, &list), (200, PAGE))]));
        let [rows, rooms] = sent.issues.as_slice() else {
            panic!("{:?}", sent.issues);
        };
        assert_eq!(title(rows), "Krossbooking: CSV rows not readable");
        assert_eq!(tag(rows, "step"), "csv-read");
        assert_eq!(
            (fact(rows, "csv_rows"), fact(rows, "csv_skipped")),
            (5.into(), 1.into())
        );
        assert_eq!(
            title(rooms),
            "Krossbooking: CSV rooms not on the cleaning page"
        );
        assert_eq!(tag(rooms, "step"), "departures-match");
        assert_eq!(fact(rooms, "rooms"), "Casa Nuova");
        assert!([rows, rooms].iter().all(|issue| tag(issue, "day") == DAY));
        assert_eq!(logs(&sent, "sync ended", &["result"]), [["ok"]]);
    }

    #[test]
    fn saving_the_jobs_is_a_log_or_an_issue() {
        let outcome = |value| serde_json::from_value::<SaveOutcome>(value).unwrap();
        let days = [DAY.to_owned(), "2026-12-25".to_owned()];
        let good = json!({ "ok": { "new_places": 1, "added": 4, "changed": 2, "removed": 0 } });
        let sent = sent(|| {
            saved("City centre", &days, &outcome(good));
            saved(
                "City centre",
                &days,
                &outcome(json!({ "error": "The disk is full, owner@example.com" })),
            );
        });
        let fields = ["account", "day", "new_places", "added", "changed"];
        assert_eq!(
            logs(&sent, "jobs saved", &fields),
            [[
                json!("City centre"),
                json!("2026-12-24, 2026-12-25"),
                json!(1),
                json!(4),
                json!(2)
            ]]
        );
        let [issue] = sent.issues.as_slice() else {
            panic!("{:?}", sent.issues);
        };
        assert_eq!(title(issue), "Krossbooking: jobs not saved");
        assert_eq!(tag(issue, "step"), SAVE_JOBS);
        assert_eq!(tag(issue, "account"), "City centre");
        assert_eq!(tag(issue, "day"), "2026-12-24, 2026-12-25");
        assert_eq!(fact(issue, "error"), "The disk is full, [hidden]");
    }

    #[test]
    fn no_guest_reaches_sentry() {
        let list = LIST.replace(";;; Operator One", ";sofa for Mario;Call Mario Rossi;Anna");
        assert_ne!(list, LIST);
        let wrong = list.replace("Camera;", "Zimmer;");
        let no_titles = list.lines().skip(1).collect::<Vec<_>>().join("\n");
        let sent = report(Ok(vec![
            day((200, &list), (200, PAGE)),
            day((200, &wrong), (200, PAGE)),
            day((200, &no_titles), (200, PAGE)),
            DayCleanings {
                day: DAY.into(),
                cleanings: Err(Failure::of_window(KbError::DeparturesDiffer {
                    on_page: 1,
                    read: 2,
                })),
            },
        ]));
        assert_eq!(sent.issues.len(), 3);
        let all = format!("{:?} {:?}", sent.issues, sent.logs);
        for private in ["Mario", "Rossi", "sofa", "Anna"] {
            assert!(!all.contains(private), "{private} in {all}");
        }
    }
}
