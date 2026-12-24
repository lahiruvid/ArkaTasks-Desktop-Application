//! Self-update when the app opens: read `latest.json`, and if it has a newer version,
//! download the installer, check its signature against the public key built into this app,
//! install it and start again. A wrong signature means no install.

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

use crate::config::{web_url, ConnectionStore};
use crate::telemetry::scrub;

/// In `tauri.conf.json` until the owner has made the update keys.
const NO_PUBLIC_KEY: &str = "UPDATER_PUBLIC_KEY_NOT_SET";
pub const EVENT: &str = "update-status";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum UpdateState {
    #[default]
    NotChecked,
    /// This build has no public key, so it cannot check a signature.
    Off,
    Checking,
    UpToDate,
    Installing,
    Failed,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct UpdateStatus {
    pub state: UpdateState,
    pub new_version: Option<String>,
    /// Milliseconds since 1970, for the "Last update check" line.
    pub last_check: Option<u64>,
}

#[derive(Default)]
pub struct Updates(Mutex<UpdateStatus>);

impl Updates {
    pub fn status(&self) -> UpdateStatus {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn set(&self, app: &AppHandle, state: UpdateState, new_version: Option<String>) {
        let status = {
            let mut status = self.0.lock().unwrap_or_else(|e| e.into_inner());
            status.state = state;
            status.new_version = new_version;
            if state == UpdateState::UpToDate || state == UpdateState::Installing {
                status.last_check = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .ok()
                    .and_then(|d| u64::try_from(d.as_millis()).ok());
            }
            status.clone()
        };
        if let Err(error) = app.emit(EVENT, status) {
            tracing::warn!(%error, "could not show the update status");
        }
    }
}

/// Which part of an update did not work, and what the updater said.
enum UpdateError {
    Check(String),
    Install(String),
}

impl UpdateError {
    fn report(&self) {
        let (title, detail) = match self {
            Self::Check(detail) => ("Update check failed", detail),
            Self::Install(detail) => ("Update not installed", detail),
        };
        tracing::error!(
            tags.step = "update-check",
            detail = scrub(detail),
            "{title}"
        );
    }
}

/// Runs once, right after the window opens.
pub async fn check_and_install(app: AppHandle) {
    let updates = app.state::<Updates>();
    if !has_public_key(&app) {
        updates.set(&app, UpdateState::Off, None);
        return;
    }
    updates.set(&app, UpdateState::Checking, None);
    match run(&app).await {
        Ok(true) => app.restart(),
        Ok(false) => updates.set(&app, UpdateState::UpToDate, None),
        Err(error) => {
            error.report();
            updates.set(&app, UpdateState::Failed, None);
        }
    }
}

/// True when a new version was installed.
async fn run(app: &AppHandle) -> Result<bool, UpdateError> {
    let check = |e: tauri_plugin_updater::Error| UpdateError::Check(e.to_string());
    let address = app.state::<std::sync::Arc<ConnectionStore>>().get();
    let address = web_url(address.update_url()).map_err(UpdateError::Check)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![address])
        .and_then(|builder| builder.build())
        .map_err(check)?;
    let Some(update) = updater.check().await.map_err(check)? else {
        return Ok(false);
    };
    tracing::info!(version = %update.version, "installing an update");
    app.state::<Updates>()
        .set(app, UpdateState::Installing, Some(update.version.clone()));
    // Checks the signature before it installs anything.
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| UpdateError::Install(e.to_string()))?;
    Ok(true)
}

fn has_public_key(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|key| key.as_str())
        .is_some_and(|key| !key.is_empty() && key != NO_PUBLIC_KEY)
}
