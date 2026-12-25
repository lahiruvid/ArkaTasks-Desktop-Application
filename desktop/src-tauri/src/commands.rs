//! The only commands React may call. They pass values on; the rules are in the other modules.

use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use time::macros::format_description;
use time::Date;

use crate::auth_link::{check_sign_in_url, AuthCallback, PendingCallback};
use crate::config::{Connection, ConnectionStore, DEFAULT_UPDATE_URL};
use crate::failed_pages::FailedPages;
use crate::krossbooking::KbError;
use crate::krossbooking_accounts::{self, Account, AccountForm};
use crate::krossbooking_day::{Reply, Warning};
use crate::krossbooking_departures::Departures;
use crate::krossbooking_report::{self, SaveOutcome, SyncReport};
use crate::krossbooking_window::{fetch_cleanings, DayCleanings, KrossbookingWindow, Mode};
use crate::save_files::{self, NewFile, Saved};
use crate::sign_in_server::WaitingSignIn;
use crate::supabase::{AccessToken, Supabase, APP_VERSION};
use crate::telemetry::{self, Problem, ReplaySettings, Telemetry};
use crate::updates::{UpdateStatus, Updates};

// ------------------------------------------------------------------ Krossbooking

#[derive(Serialize)]
pub struct KrossbookingSettings {
    accounts: Vec<Account>,
}

impl From<Connection> for KrossbookingSettings {
    fn from(saved: Connection) -> Self {
        Self {
            accounts: saved.accounts(),
        }
    }
}

#[tauri::command]
pub fn kb_settings_get(store: State<'_, Arc<ConnectionStore>>) -> KrossbookingSettings {
    store.get().into()
}

/// Adds an account, or changes the one with this id.
#[tauri::command(async)]
pub fn kb_account_save(
    store: State<'_, Arc<ConnectionStore>>,
    id: Option<String>,
    account: AccountForm,
) -> Result<KrossbookingSettings, String> {
    let saved = store.get();
    let accounts = krossbooking_accounts::save(saved.accounts(), id, account)?;
    let next = Connection {
        krossbooking_accounts: Some(accounts),
        ..saved
    };
    store.save(next).map(Into::into)
}

/// Forgets an account and its login. Its places and jobs stay.
#[tauri::command(async)]
pub fn kb_account_remove(
    app: AppHandle,
    store: State<'_, Arc<ConnectionStore>>,
    id: String,
) -> Result<KrossbookingSettings, String> {
    let saved = store.get();
    let mut accounts = saved.accounts();
    accounts.retain(|account| account.id != id);
    let next = store.save(Connection {
        krossbooking_accounts: Some(accounts),
        ..saved
    })?;
    let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    krossbooking_accounts::delete_old_sessions(&data_dir, &next.accounts());
    Ok(next.into())
}

/// Why a sync did not work, for the owner.
#[derive(Serialize)]
pub struct SyncError {
    /// True when logging in again is the way out.
    login: bool,
    message: String,
}

impl From<KbError> for SyncError {
    fn from(error: KbError) -> Self {
        Self {
            login: matches!(error, KbError::LoginExpired | KbError::Blocked),
            message: error.to_string(),
        }
    }
}

/// The cleanings of one day, or `error` when only this day failed.
#[derive(Serialize)]
pub struct DayReply {
    /// yyyy-MM-dd
    day: String,
    #[serde(flatten)]
    cleanings: Option<Departures>,
    /// What is missing next to the cleanings.
    #[serde(skip_serializing_if = "Option::is_none")]
    warnings: Option<Vec<Warning>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<SyncError>,
}

impl From<DayCleanings> for DayReply {
    fn from(DayCleanings { day, cleanings, .. }: DayCleanings) -> Self {
        match cleanings {
            Ok(read) => Self {
                day,
                warnings: Some(read.warnings()),
                cleanings: Some(read.departures),
                error: None,
            },
            Err(failure) => Self {
                day,
                warnings: None,
                cleanings: None,
                error: Some(failure.error.into()),
            },
        }
    }
}

/// Opens Krossbooking for the owner to log in, and reads the cleaning lists after that.
#[tauri::command]
pub async fn kb_connect(
    app: AppHandle,
    account_id: String,
    today: String,
) -> Result<Vec<DayReply>, SyncError> {
    read_lists(&app, &account_id, &today, Mode::Connect).await
}

/// Reads the cleaning lists of today and tomorrow with the login that is there.
#[tauri::command]
pub async fn kb_sync(
    app: AppHandle,
    account_id: String,
    today: String,
) -> Result<Vec<DayReply>, SyncError> {
    read_lists(&app, &account_id, &today, Mode::Background).await
}

/// `today` is yyyy-MM-dd, the day in Italy.
async fn read_lists(
    app: &AppHandle,
    account_id: &str,
    today: &str,
    mode: Mode,
) -> Result<Vec<DayReply>, SyncError> {
    let today =
        Date::parse(today, format_description!("[year]-[month]-[day]")).map_err(|_| SyncError {
            login: false,
            message: "This is not a date.".to_owned(),
        })?;
    let days: Vec<Date> = [Some(today), today.next_day()]
        .into_iter()
        .flatten()
        .collect();
    let accounts = app.state::<Arc<ConnectionStore>>().get().accounts();
    let account = accounts.iter().find(|account| account.id == account_id);
    let report = SyncReport::start(name_of(account, account_id), &days, mode);
    let result = match account {
        Some(account) => fetch_cleanings(app, account, &days, mode).await,
        None => Err(KbError::NoAccount),
    };
    report.end(&result);
    let result = result?;
    if let Ok(log_dir) = app.path().app_log_dir() {
        let pages = FailedPages::new(&log_dir);
        for reply in result.iter().filter_map(|day| day.not_understood.as_ref()) {
            pages.keep(account_id, reply);
        }
    }
    Ok(result.into_iter().map(DayReply::from).collect())
}

/// What the web view did with the lists of these days, for the log.
#[tauri::command]
pub fn kb_saved(
    store: State<'_, Arc<ConnectionStore>>,
    account_id: &str,
    days: Vec<String>,
    outcome: SaveOutcome,
) {
    let accounts = store.get().accounts();
    let account = accounts.iter().find(|account| account.id == account_id);
    krossbooking_report::saved(name_of(account, account_id), &days, &outcome);
}

/// For the log. The owner can have removed the account in the meantime.
fn name_of<'a>(account: Option<&'a Account>, id: &'a str) -> &'a str {
    account.map_or(id, |account| account.name.as_str())
}

/// The only command of the Krossbooking window. See `krossbooking_window.rs`.
#[tauri::command(async)]
pub fn kb_list_received(
    window: WebviewWindow,
    krossbooking: State<'_, KrossbookingWindow>,
    reply: Reply,
) -> Result<(), String> {
    let page = window.url().map_err(|e| e.to_string())?;
    krossbooking.receive(&page, reply);
    Ok(())
}

// ------------------------------------------------------------------ sign of life

/// "I am alive", every 5 minutes while an admin is signed in.
#[tauri::command]
pub async fn heartbeat(supabase: State<'_, Supabase>, access_token: String) -> Result<(), String> {
    let token = AccessToken::new(access_token);
    supabase.heartbeat(&token).await.map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ connection values

#[derive(Serialize)]
pub struct ConnectionView {
    /// Empty when the default is used.
    update_url: String,
    default_update_url: &'static str,
    sentry_dsn: String,
    has_default_sentry_dsn: bool,
}

#[tauri::command]
pub fn connection_get(store: State<'_, Arc<ConnectionStore>>) -> ConnectionView {
    let saved = store.get();
    ConnectionView {
        update_url: saved.update_url.unwrap_or_default(),
        default_update_url: DEFAULT_UPDATE_URL,
        sentry_dsn: saved.sentry_dsn.unwrap_or_default(),
        has_default_sentry_dsn: Connection::default().sentry_dsn().is_some(),
    }
}

/// Saves the two values that only the desktop app has. True when they changed, so the app
/// must restart to use them.
#[tauri::command(async)]
pub fn connection_save(
    store: State<'_, Arc<ConnectionStore>>,
    update_url: String,
    sentry_dsn: String,
) -> Result<bool, String> {
    let before = store.get();
    let after = store.save(Connection {
        update_url: Some(update_url),
        sentry_dsn: Some(sentry_dsn),
        ..before.clone()
    })?;
    Ok(before != after)
}

/// The web view's Supabase project, so the sync uses the same one.
#[tauri::command(async)]
pub fn connection_set_supabase(
    store: State<'_, Arc<ConnectionStore>>,
    url: String,
    key: String,
) -> Result<(), String> {
    let before = store.get();
    let next = Connection {
        supabase_url: Some(url),
        supabase_key: Some(key),
        ..before.clone()
    };
    if next != before {
        store.save(next)?;
    }
    Ok(())
}

// ------------------------------------------------------------------ app

#[derive(Serialize)]
pub struct AppInfo {
    version: &'static str,
    update: UpdateStatus,
}

#[tauri::command]
pub fn app_info(updates: State<'_, Updates>) -> AppInfo {
    AppInfo {
        version: APP_VERSION,
        update: updates.status(),
    }
}

#[tauri::command]
pub fn app_restart(app: AppHandle) {
    app.request_restart();
}

/// Something that went wrong in the web view, for the log and Sentry.
#[tauri::command]
pub fn report_problem(problem: Problem) {
    telemetry::report(&problem);
}

/// What the web view needs to record the screen for Sentry. `None`: Sentry is off.
#[tauri::command]
pub fn replay_settings(telemetry: State<'_, Telemetry>) -> Option<ReplaySettings> {
    telemetry.replay_settings()
}

/// The recording that runs now. New issues link to it.
#[tauri::command]
pub fn replay_started(telemetry: State<'_, Telemetry>, id: String) {
    telemetry.set_replay(id);
}

/// A part of a recording, on its way to Sentry.
#[tauri::command(async)]
pub fn send_replay(telemetry: State<'_, Telemetry>, request: Request<'_>) -> Result<(), String> {
    match request.body() {
        InvokeBody::Raw(recording) => telemetry.send_recording(recording.clone()),
        InvokeBody::Json(_) => Err("This is not a recording.".into()),
    }
}

/// Saves reports and backups where the owner says. `None`: the owner cancelled.
#[tauri::command]
pub async fn save_files(
    window: WebviewWindow,
    files: Vec<NewFile>,
) -> Result<Option<Saved>, String> {
    let result = save_files::save(&window, files).await;
    if let Err(reason) = &result {
        tracing::error!(tags.step = "save-file", reason, "File not saved");
    }
    result
}

/// Opens the file or folder that `save_files` saved last.
#[tauri::command(async)]
pub fn open_saved(app: AppHandle) -> Result<(), String> {
    save_files::open_last(&app).inspect_err(|reason| {
        tracing::error!(tags.step = "save-file", reason, "Saved file not opened");
    })
}

// ------------------------------------------------------------------ Google sign-in

/// The address where the browser must bring the answer of the next sign-in.
#[tauri::command]
pub async fn start_sign_in(app: AppHandle) -> String {
    crate::wait_for_browser(&app).await
}

/// Opens the Google sign-in page in the default browser.
#[tauri::command]
pub async fn open_sign_in(
    app: AppHandle,
    store: State<'_, Arc<ConnectionStore>>,
    url: String,
) -> Result<(), String> {
    let url = check_sign_in_url(&url, store.get().supabase_url.as_deref())?;
    crate::open_sign_in_page(&app, url).await
}

/// The answer of the last sign-in, once.
#[tauri::command]
pub fn take_auth_callback(pending: State<'_, PendingCallback>) -> Option<AuthCallback> {
    pending.take()
}

/// The sign-in has ended, so the browser tab can say how.
#[tauri::command]
pub fn finish_sign_in(waiting: State<'_, WaitingSignIn>, ok: bool) {
    waiting.end(ok);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::krossbooking_day::{DayRead, Facts, Failure, Step};
    use serde_json::{json, to_value};

    #[test]
    fn a_day_has_its_rows_or_its_error() {
        let day = |cleanings| {
            to_value(DayReply::from(DayCleanings {
                day: "2026-12-23".into(),
                cleanings,
                not_understood: None,
            }))
            .unwrap()
        };
        assert_eq!(
            day(Ok(DayRead {
                departures: Departures::default(),
                problems: vec![Failure {
                    step: Step::CsvRead,
                    ..Failure::of_window(KbError::OtherColumns)
                }],
                facts: Facts::default(),
            })),
            json!({
                "day": "2026-12-23",
                "rows": [],
                "skipped": 0,
                "not_found": [],
                "warnings": ["csv-failed"],
            })
        );
        assert_eq!(
            day(Err(Failure::of_window(KbError::LoginExpired))),
            json!({ "day": "2026-12-23", "error": {
                "login": true,
                "message": "Krossbooking login expired, log in again.",
            } })
        );
    }
}
