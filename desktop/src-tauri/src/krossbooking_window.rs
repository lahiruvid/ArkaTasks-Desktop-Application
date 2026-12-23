//! The second window: Krossbooking's own website. The owner logs in there, on Krossbooking's
//! page. The window keeps its cookies like a normal browser, so the login lasts until
//! Krossbooking ends it. This app never reads the password or the cookies.
//!
//! `krossbooking_window.js` asks for the cleaning lists inside that window and sends the
//! texts back with one command, the only one `capabilities/krossbooking.json` allows there.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use time::macros::format_description;
use time::Date;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use url::Url;
use uuid::Uuid;

use crate::krossbooking::{list_path, HotelId, KbError, ListOptions};
use crate::krossbooking_accounts::Account;
use crate::krossbooking_csv::{read_list, CleaningList, MAX_BYTES};

pub const WINDOW: &str = "krossbooking";
const SCRIPT: &str = include_str!("krossbooking_window.js");
/// For a sync in the background. A login has as much time as the owner needs.
const LONGEST_WAIT: Duration = Duration::from_secs(45);
const TRY_AGAIN_AFTER: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Shows the window and waits until the owner has logged in.
    Connect,
    /// Stays hidden and uses the login that is there.
    Background,
}

/// What Krossbooking wants cleaned on one day, or why that list did not arrive. One day can
/// fail while the other one works.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DayList {
    /// yyyy-MM-dd
    pub day: String,
    pub list: Result<CleaningList, KbError>,
}

/// The answer to one request, as the Krossbooking window saw it. Status 0: no connection.
#[derive(Debug)]
pub struct Reply {
    pub day: String,
    pub status: u16,
    pub text: String,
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

/// Opens the window of one account, waits for the cleaning lists of all `days` and closes it
/// again. An error means that no day has an answer. The accounts share one window, one after the other, but not their cookies.
#[tracing::instrument(name = "krossbooking.lists", skip_all)]
pub async fn fetch_lists(
    app: &AppHandle,
    account: &Account,
    options: ListOptions,
    days: &[Date],
    mode: Mode,
) -> Result<Vec<DayList>, KbError> {
    let state = app.state::<KrossbookingWindow>();
    let Ok(_one_at_a_time) = state.running.try_lock() else {
        return Err(KbError::Busy);
    };
    let days = days
        .iter()
        .map(|day| (day_key(*day), list_path(*day, options)))
        .collect::<Vec<_>>();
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

    let keys = days.iter().map(|(day, _)| day.as_str()).collect::<Vec<_>>();
    let mut answers = Answers::new(&keys);
    let ended = match open(app, id, &address, session, &days, mode) {
        Err(error) => {
            tracing::error!(%error, "could not open the Krossbooking window");
            Err(KbError::WindowFailed)
        }
        Ok(()) if mode == Mode::Connect => answers.collect(&mut replies, mode).await,
        Ok(()) => tokio::time::timeout(LONGEST_WAIT, answers.collect(&mut replies, mode))
            .await
            .unwrap_or(Err(KbError::Timeout)),
    };
    state.stop_waiting(id);
    close(app).await;
    let result = answers.finish(ended);
    match &result {
        Ok(lists) => lists.iter().for_each(log_list),
        Err(error) => tracing::warn!(%error, "no lists from Krossbooking"),
    }
    result
}

fn log_list(DayList { day, list }: &DayList) {
    match list {
        Ok(list) => tracing::info!(
            day,
            rows = list.rows.len(),
            skipped = list.skipped,
            "list read"
        ),
        Err(error) => tracing::warn!(day, %error, "no list for this day"),
    }
}

fn open(
    app: &AppHandle,
    id: Uuid,
    address: &Url,
    session: Option<PathBuf>,
    days: &[(String, String)],
    mode: Mode,
) -> tauri::Result<()> {
    let show = mode == Mode::Connect;
    let mut builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(address.clone()))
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

fn script(address: &Url, days: &[(String, String)], mode: Mode) -> String {
    let lists = days
        .iter()
        .map(|(day, path)| json!({ "day": day, "path": path }))
        .collect::<Vec<_>>();
    let try_again_after = (mode == Mode::Connect).then_some(TRY_AGAIN_AFTER.as_millis() as u64);
    let settings = json!({
        "origin": address.origin().ascii_serialization(),
        "lists": lists,
        // One more than allowed, so that a list that is too big is noticed.
        "maxLength": MAX_BYTES + 1,
        "tryAgainAfter": try_again_after,
    });
    SCRIPT.replace("__SETTINGS__", &settings.to_string())
}

/// The answers that have arrived so far, for the days that were asked for.
struct Answers(Vec<(String, Option<Result<CleaningList, KbError>>)>);

impl Answers {
    fn new(days: &[&str]) -> Self {
        Self(days.iter().map(|day| ((*day).to_owned(), None)).collect())
    }

    /// Waits until every day has an answer.
    async fn collect(
        &mut self,
        replies: &mut UnboundedReceiver<Reply>,
        mode: Mode,
    ) -> Result<(), KbError> {
        while self.0.iter().any(|(_, answer)| answer.is_none()) {
            let reply = replies.recv().await.ok_or(KbError::WindowClosed)?;
            let Some((_, answer)) = self.0.iter_mut().find(|(day, _)| *day == reply.day) else {
                continue;
            };
            match read_reply(&reply) {
                // The owner is still logging in, or sees the problem in the window.
                Err(KbError::LoginExpired | KbError::Blocked | KbError::Unreachable)
                    if mode == Mode::Connect => {}
                // A list that is there stays, whatever a later answer says.
                Err(_) if matches!(answer, Some(Ok(_))) => {}
                result => *answer = Some(result),
            }
        }
        Ok(())
    }

    /// `ended`: why the wait ended. That is also the problem of a day without an answer.
    fn finish(self, ended: Result<(), KbError>) -> Result<Vec<DayList>, KbError> {
        let error = ended.err();
        if let Some(error) = &error {
            if self.0.iter().all(|(_, answer)| answer.is_none()) {
                return Err(error.clone());
            }
        }
        let missing = error.unwrap_or(KbError::Timeout);
        Ok(self
            .0
            .into_iter()
            .map(|(day, answer)| DayList {
                day,
                list: answer.unwrap_or_else(|| Err(missing.clone())),
            })
            .collect())
    }
}

fn read_reply(reply: &Reply) -> Result<CleaningList, KbError> {
    match reply.status {
        200 => read_list(&reply.text),
        0 => Err(KbError::Unreachable),
        401 => Err(KbError::LoginExpired),
        403 => Err(KbError::Blocked),
        429 | 500..=599 => Err(KbError::Server(reply.status)),
        other => Err(KbError::Unexpected(other)),
    }
}

fn day_key(day: Date) -> String {
    day.format(format_description!("[year]-[month]-[day]"))
        .unwrap_or_default()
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

    const LIST: &str = "ID;Check-out time;Room;Address;Next check-in;Guests next check-in;Beds type;Notes;Operator\n101;;Suite Uno;;2026-12-22;2;;;";
    const LOGIN_PAGE: &str = "<!DOCTYPE html><html></html>";
    const DAYS: [&str; 2] = ["2026-12-22", "2026-12-23"];

    fn reply(day: &str, status: u16, text: &str) -> Reply {
        Reply {
            day: day.into(),
            status,
            text: text.into(),
        }
    }

    /// Everything the window sent, then the owner closed it.
    async fn collected(mode: Mode, sent: Vec<Reply>) -> Result<Vec<DayList>, KbError> {
        let (sender, mut replies) = unbounded_channel();
        for reply in sent {
            sender.send(reply).unwrap();
        }
        drop(sender);
        let mut answers = Answers::new(&DAYS);
        let ended = answers.collect(&mut replies, mode).await;
        answers.finish(ended)
    }

    /// Rows of each day, or its error.
    fn rows(lists: &[DayList]) -> Vec<(&str, Result<usize, &KbError>)> {
        lists
            .iter()
            .map(|l| (l.day.as_str(), l.list.as_ref().map(|list| list.rows.len())))
            .collect()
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
        assert!(lists.iter().all(|l| l.list == Err(KbError::LoginExpired)));

        let mut sent = logged_out();
        sent.extend([reply(DAYS[0], 200, LIST), reply(DAYS[1], 200, LIST)]);
        let lists = collected(Mode::Connect, sent).await.unwrap();
        assert!(lists.iter().all(|l| l.list.is_ok()));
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
            assert!(lists.iter().all(|l| l.list.as_ref() == Err(&expected)));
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
            window.receive(&url(page), reply(page, 200, LIST));
        }
        window.receive(
            &url("https://demo-hotel.krossbooking.com/admin/"),
            reply("right", 200, LIST),
        );
        window.stop_waiting(Uuid::new_v4()); // an older window
        window.receive(
            &url("https://demo-hotel.krossbooking.com/admin/"),
            reply("still open", 200, LIST),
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
        let days = [(DAYS[0].to_owned(), "/list?data=1".to_owned())];
        let background = script(&address, &days, Mode::Background);
        assert!(background.contains(r#""origin":"https://demo-hotel.krossbooking.com""#));
        assert!(background.contains(r#""tryAgainAfter":null"#));
        assert!(!background.contains("__SETTINGS__"));
        assert!(script(&address, &days, Mode::Connect).contains(r#""tryAgainAfter":5000"#));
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
