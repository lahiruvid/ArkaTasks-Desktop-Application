//! The only commands React may call. They pass values on; the rules are in the other modules.

use std::sync::Arc;

use secrecy::SecretString;
use serde::Serialize;
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::auth_link::{check_sign_in_url, AuthCallback, PendingCallback};
use crate::config::{Connection, ConnectionStore, DEFAULT_UPDATE_URL};
use crate::credentials::CredentialStore;
use crate::krossbooking::{HotelId, KrossbookingClient, Login};
use crate::supabase::{AccessToken, CloudApi, APP_VERSION};
use crate::sync::{AccountResult, SyncService};
use crate::telemetry::scrub;
use crate::updates::{UpdateStatus, Updates};

/// The parts of the app that the commands use. Built once in `lib.rs`.
pub struct Services {
    pub credentials: Arc<dyn CredentialStore>,
    pub krossbooking: Arc<dyn KrossbookingClient>,
    pub cloud: Arc<dyn CloudApi>,
    pub sync: SyncService,
    pub device_id: String,
}

// ------------------------------------------------------------------ Krossbooking

#[tauri::command(async)]
pub fn kb_save_password(
    services: State<'_, Services>,
    account_id: Uuid,
    password: String,
) -> Result<(), String> {
    let password: SecretString = password.into();
    services.credentials.save(account_id, &password)
}

#[tauri::command(async)]
pub fn kb_delete_password(services: State<'_, Services>, account_id: Uuid) -> Result<(), String> {
    services.credentials.delete(account_id)
}

/// Tries a login. Saves nothing.
#[tauri::command]
pub async fn kb_test_login(
    services: State<'_, Services>,
    hotel_id: String,
    username: String,
    password: String,
) -> Result<(), String> {
    let password: SecretString = password.into();
    let login = Login {
        hotel: HotelId::parse(&hotel_id).map_err(|e| e.to_string())?,
        username: username.trim().to_owned(),
        password,
    };
    let result = services.krossbooking.login(&login).await;
    result.map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn kb_sync_all(
    services: State<'_, Services>,
    access_token: String,
) -> Result<Vec<AccountResult>, String> {
    let token = AccessToken::new(access_token);
    services
        .sync
        .sync_all(&token)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn kb_sync_account(
    services: State<'_, Services>,
    account_id: Uuid,
    access_token: String,
) -> Result<AccountResult, String> {
    let token = AccessToken::new(access_token);
    let result = services.sync.sync_account(&token, account_id).await;
    result.map_err(|e| e.to_string())
}

/// "I am alive", every 5 minutes while an admin is signed in.
#[tauri::command]
pub async fn heartbeat(services: State<'_, Services>, access_token: String) -> Result<(), String> {
    let token = AccessToken::new(access_token);
    let result = services.cloud.heartbeat(&token, &services.device_id).await;
    result.map_err(|e| e.to_string())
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
