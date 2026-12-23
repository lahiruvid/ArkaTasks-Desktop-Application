//! The only commands React may call. They pass values on; the rules are in the other modules.

use std::io::ErrorKind;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use time::macros::format_description;
use time::Date;

use crate::auth_link::{check_sign_in_url, AuthCallback, PendingCallback};
use crate::config::{Connection, ConnectionStore, DEFAULT_UPDATE_URL};
use crate::krossbooking::{KbError, ListOptions};
use crate::krossbooking_accounts::{self, Account};
use crate::krossbooking_window::{fetch_lists, DayList, KrossbookingWindow, Mode, Reply};
use crate::supabase::{AccessToken, Supabase, APP_VERSION};
use crate::telemetry::scrub;
use crate::updates::{UpdateStatus, Updates};

// ------------------------------------------------------------------ Krossbooking

#[derive(Serialize)]
pub struct KrossbookingSettings {
    accounts: Vec<Account>,
    options: ListOptions,
}

impl From<Connection> for KrossbookingSettings {
    fn from(saved: Connection) -> Self {
        Self {
            accounts: saved.accounts(),
            options: saved.krossbooking_options,
        }
    }
}

#[tauri::command]
pub fn kb_settings_get(store: State<'_, Arc<ConnectionStore>>) -> KrossbookingSettings {
    store.get().into()
}

#[tauri::command(async)]
pub fn kb_options_save(
    store: State<'_, Arc<ConnectionStore>>,
    options: ListOptions,
) -> Result<KrossbookingSettings, String> {
    let next = Connection {
        krossbooking_options: options,
        ..store.get()
    };
    store.save(next).map(Into::into)
}

/// Adds an account, or changes the one with this id. `address` may be a whole address.
#[tauri::command(async)]
pub fn kb_account_save(
    store: State<'_, Arc<ConnectionStore>>,
    id: Option<String>,
    name: String,
    address: String,
) -> Result<KrossbookingSettings, String> {
    let saved = store.get();
    let accounts = krossbooking_accounts::save(saved.accounts(), id, name, address)?;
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
    let (removed, kept): (Vec<_>, Vec<_>) = saved.accounts().into_iter().partition(|a| a.id == id);
    let next = Connection {
        krossbooking_accounts: Some(kept),
        ..saved
    };
    let settings = store.save(next)?.into();
    let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    for session in removed.iter().filter_map(|a| a.session_dir(&data_dir)) {
        match std::fs::remove_dir_all(session) {
            Err(error) if error.kind() != ErrorKind::NotFound => {
                tracing::warn!(%error, "could not delete the login of a removed account");
            }
            _ => {}
        }
    }
    Ok(settings)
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

/// Opens Krossbooking for the owner to log in, and reads the cleaning lists after that.
#[tauri::command]
pub async fn kb_connect(
    app: AppHandle,
    account_id: String,
    today: String,
) -> Result<Vec<DayList>, SyncError> {
    read_lists(&app, &account_id, &today, Mode::Connect).await
}

/// Reads the cleaning lists of today and tomorrow with the login that is there.
#[tauri::command]
pub async fn kb_sync(
    app: AppHandle,
    account_id: String,
    today: String,
) -> Result<Vec<DayList>, SyncError> {
    read_lists(&app, &account_id, &today, Mode::Background).await
}

/// `today` is yyyy-MM-dd, the day on the owner's screen.
async fn read_lists(
    app: &AppHandle,
    account_id: &str,
    today: &str,
    mode: Mode,
) -> Result<Vec<DayList>, SyncError> {
    let today =
        Date::parse(today, format_description!("[year]-[month]-[day]")).map_err(|_| SyncError {
            login: false,
            message: "This is not a date.".to_owned(),
        })?;
    let days: Vec<Date> = [Some(today), today.next_day()]
        .into_iter()
        .flatten()
        .collect();
    let saved = app.state::<Arc<ConnectionStore>>().get();
    let account = saved
        .accounts()
        .into_iter()
        .find(|a| a.id == account_id)
        .ok_or(KbError::NoAccount)?;
    let lists = fetch_lists(app, &account, saved.krossbooking_options, &days, mode).await?;
    Ok(lists)
}

/// The only command of the Krossbooking window. See `krossbooking_window.rs`.
#[tauri::command(async)]
pub fn kb_list_received(
    window: WebviewWindow,
    krossbooking: State<'_, KrossbookingWindow>,
    day: String,
    status: u16,
    text: String,
) -> Result<(), String> {
    let page = window.url().map_err(|e| e.to_string())?;
    krossbooking.receive(&page, Reply { day, status, text });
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

/// A crash of the React screens, for the log and Sentry.
#[tauri::command]
pub fn report_ui_error(message: String) {
    let message: String = message.chars().take(1500).collect();
    tracing::error!("screen error: {}", scrub(&message));
}

// ------------------------------------------------------------------ Google sign-in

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
