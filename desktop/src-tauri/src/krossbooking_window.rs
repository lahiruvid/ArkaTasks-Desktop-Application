//! The second window: Krossbooking's own website. The owner logs in there, on Krossbooking's
//! page. The window keeps its cookies like a normal browser, so the login lasts until
//! Krossbooking ends it. This app never reads the password or the cookies.
//!
//! `krossbooking_window.js` asks for the cleaning list and the cleaning page of each day inside
//! that window and sends the texts back with one command, the only one that
//! `capabilities/krossbooking.json` allows there. `krossbooking_day.rs` reads them.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Manager, WebviewUrl, WindowEvent};
use time::{Date, OffsetDateTime};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use url::Url;
use uuid::Uuid;

use crate::browser::{self, ACCEPT_LANGUAGE};
use crate::krossbooking::{iso_day, list_path, page_path, HotelId, KbError};
use crate::krossbooking_accounts::Account;
use crate::krossbooking_day::{is_not_understood, read_day, DayRead, Failure, Reply};
use crate::krossbooking_page::MAX_BYTES;

pub const WINDOW: &str = "krossbooking";
const SCRIPT: &str = include_str!("krossbooking_window.js");
/// For a sync in the background. A login has as much time as the owner needs.
const LONGEST_WAIT: Duration = Duration::from_secs(45);
/// The cleanings do not need the list (CSV), so they do not wait longer for it.
const LONGEST_WAIT_FOR_LIST: Duration = Duration::from_secs(12);
const TRY_AGAIN_AFTER: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Shows the window and waits until the owner has logged in.
    Connect,
    /// Stays hidden and uses the login that is there.
    Background,
}

/// What the owner has to clean on one day, or why that is not known. One day can fail while
/// the other one works.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayCleanings {
    /// yyyy-MM-dd
    pub day: String,
    pub cleanings: Result<DayRead, Failure>,
    /// What Krossbooking sent, when this app did not understand it.
    pub not_understood: Option<Reply>,
}

struct Waiting {
    id: Uuid,
    origin: String,
    replies: UnboundedSender<Reply>,
}

#[derive(Default)]
pub struct KrossbookingWindow {
    /// One sync at a time: there is one window.
    running: tokio::sync::Mutex<()>,
    waiting: Mutex<Option<Waiting>>,
}

impl KrossbookingWindow {
    /// Takes an answer only while a sync waits for it, and only from the owner's own
    /// Krossbooking address.
    pub fn receive(&self, page: &Url, reply: Reply) {
        let waiting = self.waiting.lock().unwrap_or_else(|e| e.into_inner());
        match waiting.as_ref() {
            Some(sync) if page.origin().ascii_serialization() == sync.origin => {
                // The sync can have ended a moment ago.
                let _ = sync.replies.send(reply);
            }
            _ => tracing::warn!(host = page.host_str(), "ignored an unexpected list"),
        }
    }

    fn wait_for(&self, sync: Waiting) {
        *self.waiting.lock().unwrap_or_else(|e| e.into_inner()) = Some(sync);
    }

    /// Dropping the sender ends the wait for answers.
    fn stop_waiting(&self, id: Uuid) {
        let mut waiting = self.waiting.lock().unwrap_or_else(|e| e.into_inner());
        if waiting.as_ref().is_some_and(|sync| sync.id == id) {
            *waiting = None;
        }
    }
}

/// Opens the window of one account, waits for the cleanings of all `days` and closes it
/// again. An error means that no day has an answer. The accounts share one window, one after
/// the other, but not their cookies.
#[tracing::instrument(name = "krossbooking.lists", skip_all)]
pub async fn fetch_cleanings(
    app: &AppHandle,
    account: &Account,
    days: &[Date],
    mode: Mode,
) -> Result<Vec<DayCleanings>, KbError> {
    let state = app.state::<KrossbookingWindow>();
    let Ok(_one_at_a_time) = state.running.try_lock() else {
        return Err(KbError::Busy);
    };
    let (sender, mut replies) = unbounded_channel();
    let id = Uuid::new_v4();
    let address = address(&HotelId::parse(&account.hotel_id)?)?;
    let session = app
        .path()
        .app_local_data_dir()
        .map(|dir| account.session_dir(&dir))
        .map_err(|_| KbError::WindowFailed)?;
    state.wait_for(Waiting {
        id,
        origin: address.origin().ascii_serialization(),
        replies: sender,
    });

    let mut answers = Answers::new(days);
    let ended = match open(app, id, &address, session, days, mode) {
        Err(error) => {
            tracing::warn!(%error, "could not open the Krossbooking window");
            Err(KbError::WindowFailed)
        }
        Ok(()) if mode == Mode::Connect => answers.collect(&mut replies, mode).await,
        Ok(()) => tokio::time::timeout(LONGEST_WAIT, answers.collect(&mut replies, mode))
            .await
            .unwrap_or(Err(KbError::Timeout)),
    };
    state.stop_waiting(id);
    close(app).await;
    answers.finish(ended)
}

fn open(
    app: &AppHandle,
    id: Uuid,
    address: &Url,
    session: Option<PathBuf>,
    days: &[Date],
    mode: Mode,
) -> tauri::Result<()> {
    let show = mode == Mode::Connect;
    let mut builder = browser::window(app, WINDOW, WebviewUrl::External(address.clone()))
        .title("Krossbooking")
        .inner_size(1100.0, 780.0)
        .center()
        .visible(show)
        .skip_taskbar(!show)
        .focused(show)
        .initialization_script(script(address, days, mode))
        .on_navigation(is_krossbooking_page)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_, _| false);
    if let Some(dir) = session {
        builder = builder.data_directory(dir);
    }
    let window = builder.build()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            handle.state::<KrossbookingWindow>().stop_waiting(id);
        }
    });
    Ok(())
}

/// Closes the window, if it is open, and waits until its name is free again.
async fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        if let Err(error) = window.destroy() {
            tracing::warn!(%error, "could not close the Krossbooking window");
        }
    }
    for _ in 0..40 {
        if app.get_webview_window(WINDOW).is_none() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn script(address: &Url, days: &[Date], mode: Mode) -> String {
    let now = OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
    let days = days
        .iter()
        .map(|day| {
            json!({
                "day": iso_day(*day),
                "list": list_path(*day),
                "page": page_path(*day, now),
            })
        })
        .collect::<Vec<_>>();
    let try_again_after = (mode == Mode::Connect).then_some(TRY_AGAIN_AFTER.as_millis() as u64);
    let settings = json!({
        "origin": address.origin().ascii_serialization(),
        "days": days,
        "acceptLanguage": ACCEPT_LANGUAGE,
        // One more than allowed, so that a text that is too big is noticed.
        "maxLength": MAX_BYTES + 1,
        "listTimeout": LONGEST_WAIT_FOR_LIST.as_millis() as u64,
        "tryAgainAfter": try_again_after,
    });
    SCRIPT.replace("__SETTINGS__", &settings.to_string())
}

/// One day that was asked for, and what is known about it so far.
struct Asked {
    day: Date,
    answer: Option<Result<DayRead, Failure>>,
    not_understood: Option<Reply>,
}

struct Answers(Vec<Asked>);

impl Answers {
    fn new(days: &[Date]) -> Self {
        let asked = |day: &Date| Asked {
            day: *day,
            answer: None,
            not_understood: None,
        };
        Self(days.iter().map(asked).collect())
    }

    /// Waits until every day has an answer.
    async fn collect(
        &mut self,
        replies: &mut UnboundedReceiver<Reply>,
        mode: Mode,
    ) -> Result<(), KbError> {
        while self.0.iter().any(|asked| asked.answer.is_none()) {
            let reply = replies.recv().await.ok_or(KbError::WindowClosed)?;
            let Some(asked) = self.0.iter_mut().find(|a| iso_day(a.day) == reply.day) else {
                continue;
            };
            match read_day(&reply, asked.day) {
                // The owner is still logging in, or sees the problem in the window.
                Err(failure) if mode == Mode::Connect && is_not_logged_in(&failure.error) => {}
                // Cleanings that are there stay, whatever a later answer says.
                Err(_) if matches!(asked.answer, Some(Ok(_))) => {}
                result => {
                    asked.not_understood = is_not_understood(&result).then_some(reply);
                    asked.answer = Some(result);
                }
            }
        }
        Ok(())
    }

    /// `ended`: why the wait ended. That is also the problem of a day without an answer.
    fn finish(self, ended: Result<(), KbError>) -> Result<Vec<DayCleanings>, KbError> {
        let error = ended.err();
        if let Some(error) = &error {
            if self.0.iter().all(|asked| asked.answer.is_none()) {
                return Err(error.clone());
            }
        }
        let missing = Failure::of_window(error.unwrap_or(KbError::Timeout));
        Ok(self
            .0
            .into_iter()
            .map(|asked| DayCleanings {
                day: iso_day(asked.day),
                cleanings: asked.answer.unwrap_or_else(|| Err(missing.clone())),
                not_understood: asked.not_understood,
            })
            .collect())
    }
}

fn is_not_logged_in(error: &KbError) -> bool {
    matches!(
        error,
        KbError::LoginExpired
            | KbError::Blocked
            | KbError::Unreachable
            // The owner can have logged in after the page was asked for, and before the list.
            | KbError::NotTheCleaningPage
    )
}

#[cfg(not(feature = "e2e"))]
fn address(hotel: &HotelId) -> Result<Url, KbError> {
    hotel.address()
}

/// End-to-end tests: a fake Krossbooking on this computer.
#[cfg(feature = "e2e")]
fn address(hotel: &HotelId) -> Result<Url, KbError> {
    hotel.address()?;
    std::env::var("ARKATASKS_E2E_KROSSBOOKING")
        .ok()
        .and_then(|server| Url::parse(&server).ok())
        .ok_or(KbError::WindowFailed)
}

/// The window stays on Krossbooking.
fn is_krossbooking_page(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let krossbooking = url.scheme() == "https" && host.ends_with(".krossbooking.com");
    let fake_server = cfg!(feature = "e2e") && host == "127.0.0.1";
    krossbooking || fake_server || url.as_str() == "about:blank"
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::krossbooking_day::{Answer, Step, Warning};

    const LIST: &str = "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator\n101;;Suite Uno;;2026-12-22;2;;;Operator One";
    /// As Krossbooking sends it: a script makes the form.
    const LOGIN_PAGE: &str = "<!doctype html><html><body><div id=\"app\"></div></body></html>";
    const DAYS: [&str; 2] = ["2026-12-22", "2026-12-23"];

    /// The same status for both requests of a day.
    fn reply(day: &str, status: u16, text: &str) -> Reply {
        let answer = |text: String| Answer { status, text };
        Reply {
            day: day.into(),
            list: answer(text.into()),
            page: answer(if text == LIST { page(day) } else { text.into() }),
        }
    }

    /// The cleaning page with one room, which guests leave.
    fn page(day: &str) -> String {
        let [y, m, d] = [&day[0..4], &day[5..7], &day[8..10]];
        format!(
            r#"<input id="date" value="{d}/{m}/{y}"><table><tr class="roomrow rowdep">
            <td><b>Suite Uno</b></td>
            <td><span class="label label-danger"><i class="fa fa-sign-out"></i> Departure
            <i class="fa fa-user"></i> 2</span></td>
            <td id="manutenzione7"></td></tr></table>
            <p><b>Total arrivals</b>: 0 rooms / 0 guests</p>
            <p><b>Total departures</b>: 1 rooms / 2 guests</p>"#
        )
    }

    fn dates() -> [Date; 2] {
        [22, 23].map(|day| Date::from_calendar_date(2026, time::Month::December, day).unwrap())
    }

    /// Everything the window sent, then the owner closed it.
    async fn collected(mode: Mode, sent: Vec<Reply>) -> Result<Vec<DayCleanings>, KbError> {
        let (sender, mut replies) = unbounded_channel();
        for reply in sent {
            sender.send(reply).unwrap();
        }
        drop(sender);
        let mut answers = Answers::new(&dates());
        let ended = answers.collect(&mut replies, mode).await;
        answers.finish(ended)
    }

    /// Cleanings of each day, or its error.
    fn rows(days: &[DayCleanings]) -> Vec<(&str, Result<usize, &KbError>)> {
        let count = |read: &DayRead| read.departures.rows.len();
        days.iter()
            .map(|DayCleanings { day, cleanings, .. }| {
                let cleanings = cleanings.as_ref().map(count).map_err(|f| &f.error);
                (day.as_str(), cleanings)
            })
            .collect()
    }

    fn all_failed(days: &[DayCleanings], error: &KbError) -> bool {
        rows(days).iter().all(|(_, result)| *result == Err(error))
    }

    #[tokio::test]
    async fn waits_for_both_days_in_any_order() {
        let sent = vec![
            reply(DAYS[1], 200, LIST),
            reply("2020-01-01", 200, LIST), // nobody asked for this day
            reply(DAYS[1], 200, LIST),
            reply(DAYS[0], 200, LIST),
        ];
        let lists = collected(Mode::Background, sent).await.unwrap();
        assert_eq!(rows(&lists), [(DAYS[0], Ok(1)), (DAYS[1], Ok(1))]);
    }

    #[tokio::test]
    async fn the_login_page_ends_a_background_sync_but_not_a_login() {
        let logged_out = || {
            vec![
                reply(DAYS[0], 200, LOGIN_PAGE),
                reply(DAYS[1], 200, LOGIN_PAGE),
            ]
        };
        let lists = collected(Mode::Background, logged_out()).await.unwrap();
        assert!(all_failed(&lists, &KbError::LoginExpired));

        let mut sent = logged_out();
        sent.extend([reply(DAYS[0], 200, LIST), reply(DAYS[1], 200, LIST)]);
        let lists = collected(Mode::Connect, sent).await.unwrap();
        assert!(lists.iter().all(|l| l.cleanings.is_ok()));
    }

    #[tokio::test]
    async fn one_day_can_fail_alone() {
        let sent = vec![reply(DAYS[0], 200, LIST), reply(DAYS[1], 503, "")];
        let lists = collected(Mode::Background, sent).await.unwrap();
        assert_eq!(
            rows(&lists),
            [(DAYS[0], Ok(1)), (DAYS[1], Err(&KbError::Server(503)))]
        );
        // The window went away before the second answer.
        let sent = vec![reply(DAYS[0], 200, LIST)];
        let lists = collected(Mode::Background, sent).await.unwrap();
        assert_eq!(
            rows(&lists),
            [(DAYS[0], Ok(1)), (DAYS[1], Err(&KbError::WindowClosed))]
        );
        let failure = lists[1].cleanings.as_ref().unwrap_err();
        assert_eq!(failure.step, Step::LoginWindow);
    }

    #[tokio::test]
    async fn the_list_never_counts_without_the_page() {
        let page = |text: String, status| Reply {
            page: Answer { status, text },
            ..reply(DAYS[0], 200, LIST)
        };
        for (page, expected) in [
            (page(String::new(), 0), KbError::Unreachable),
            (page(String::new(), 500), KbError::Server(500)),
            (
                page("<p>New page</p>".into(), 200),
                KbError::NotTheCleaningPage,
            ),
        ] {
            let sent = vec![page, reply(DAYS[1], 200, LIST)];
            let days = collected(Mode::Background, sent).await.unwrap();
            assert_eq!(rows(&days), [(DAYS[0], Err(&expected)), (DAYS[1], Ok(1))]);
        }
    }

    #[tokio::test]
    async fn the_page_counts_without_the_list() {
        let without_list = |status, text: &str| Reply {
            list: Answer {
                status,
                text: text.into(),
            },
            ..reply(DAYS[0], 200, LIST)
        };
        for (sent, is_kept) in [
            (without_list(0, ""), false),
            (without_list(408, ""), false),
            (without_list(200, LOGIN_PAGE), false),
            (without_list(200, "Zimmer;Adresse"), true),
        ] {
            for mode in [Mode::Background, Mode::Connect] {
                let sent = vec![sent.clone(), reply(DAYS[1], 200, LIST)];
                let days = collected(mode, sent.clone()).await.unwrap();
                assert_eq!(rows(&days), [(DAYS[0], Ok(1)), (DAYS[1], Ok(1))]);
                let warnings = |day: &DayCleanings| day.cleanings.as_ref().unwrap().warnings();
                assert_eq!(warnings(&days[0]), [Warning::CsvFailed]);
                assert_eq!(warnings(&days[1]), []);
                let kept = days[0].not_understood.as_ref();
                assert_eq!(kept, is_kept.then_some(&sent[0]));
                assert_eq!(days[1].not_understood, None);
            }
        }
    }

    #[tokio::test]
    async fn closing_the_window_ends_the_wait() {
        let sent = vec![reply(DAYS[0], 200, LOGIN_PAGE)];
        assert_eq!(
            collected(Mode::Connect, sent).await,
            Err(KbError::WindowClosed)
        );
    }

    #[tokio::test]
    async fn every_answer_has_a_clear_message() {
        for (status, text, expected) in [
            (0, "", KbError::Unreachable),
            (401, "", KbError::LoginExpired),
            (403, "", KbError::Blocked),
            (404, "", KbError::Unexpected(404)),
            (503, "", KbError::Server(503)),
        ] {
            let sent = DAYS.map(|day| reply(day, status, text)).into();
            let lists = collected(Mode::Background, sent).await.unwrap();
            assert!(all_failed(&lists, &expected));
        }
    }

    #[tokio::test]
    async fn takes_a_list_only_from_the_owners_krossbooking() {
        let window = KrossbookingWindow::default();
        let url = |text: &str| Url::parse(text).unwrap();
        let (sender, mut replies) = unbounded_channel();
        let id = Uuid::new_v4();
        window.receive(
            &url("https://demo-hotel.krossbooking.com/"),
            reply(DAYS[0], 200, LIST),
        );
        window.wait_for(Waiting {
            id,
            origin: "https://demo-hotel.krossbooking.com".into(),
            replies: sender,
        });
        for page in [
            "https://other.krossbooking.com/",
            "http://demo-hotel.krossbooking.com/",
            "https://example.com/",
        ] {
            window.receive(&url(page), reply(page, 200, ""));
        }
        window.receive(
            &url("https://demo-hotel.krossbooking.com/admin/"),
            reply("right", 200, ""),
        );
        window.stop_waiting(Uuid::new_v4()); // an older window
        window.receive(
            &url("https://demo-hotel.krossbooking.com/admin/"),
            reply("still open", 200, ""),
        );
        window.stop_waiting(id);
        assert_eq!(replies.recv().await.unwrap().day, "right");
        assert_eq!(replies.recv().await.unwrap().day, "still open");
        assert!(replies.recv().await.is_none());
    }

    #[test]
    fn the_window_stays_on_krossbooking() {
        for (url, stays) in [
            ("https://demo-hotel.krossbooking.com/admin/", true),
            ("about:blank", true),
            ("http://demo-hotel.krossbooking.com/", false),
            ("https://krossbooking.com.example.com/", false),
            ("https://evilkrossbooking.com/", false),
            ("file:///C:/Windows/", false),
        ] {
            assert_eq!(
                is_krossbooking_page(&Url::parse(url).unwrap()),
                stays,
                "{url}"
            );
        }
    }

    #[test]
    fn the_script_gets_its_settings() {
        let address = Url::parse("https://demo-hotel.krossbooking.com/").unwrap();
        let background = script(&address, &dates(), Mode::Background);
        assert!(background.contains(r#""origin":"https://demo-hotel.krossbooking.com""#));
        assert!(background.contains(r#""tryAgainAfter":null"#));
        assert!(background.contains(r#""listTimeout":12000"#));
        assert!(background.contains(r#""acceptLanguage":"en-GB,en;q=0.9""#));
        assert!(background.contains("/admin/pulizia/download-csv?data=22%2F12%2F2026"));
        assert!(background.contains("/admin/pulizia?data=23%2F12%2F2026"));
        assert!(!background.contains("__SETTINGS__"));
        assert!(script(&address, &dates(), Mode::Connect).contains(r#""tryAgainAfter":5000"#));
    }

    #[test]
    fn the_window_may_call_one_command_and_only_from_krossbooking() {
        let rules: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/krossbooking.json")).unwrap();
        assert_eq!(rules["windows"], json!([WINDOW]));
        assert_eq!(rules["local"], json!(false));
        assert_eq!(
            rules["remote"]["urls"],
            json!(["https://*.krossbooking.com"])
        );
        assert_eq!(rules["permissions"], json!(["allow-kb-list-received"]));
        let main: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        assert!(main.get("remote").is_none());
        assert!(!main.to_string().contains("kb-list-received"));
    }
}
