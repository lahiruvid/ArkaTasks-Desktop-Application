//! ArkaTasks for Windows: the owner web app in a window, plus the Krossbooking place sync.

mod auth_link;
mod commands;
mod config;
mod credentials;
mod krossbooking;
mod mapping;
mod supabase;
mod sync;
mod telemetry;
mod updates;

use std::error::Error;
use std::sync::Arc;

use tauri::webview::NewWindowResponse;
use tauri::{App, AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use url::Url;

use crate::auth_link::{AuthCallback, PendingCallback};
use crate::commands::Services;
use crate::config::ConnectionStore;
use crate::credentials::{CredentialStore, SystemCredentialStore, UnavailableCredentialStore};
use crate::krossbooking::{HttpKrossbookingClient, KrossbookingClient};
use crate::supabase::{CloudApi, HttpSupabase};
use crate::sync::SyncService;
use crate::updates::Updates;

const MAIN_WINDOW: &str = "main";
const AUTH_EVENT: &str = "auth-callback";
/// Links in the app that open in the normal browser. Everything else is ignored.
const OUTSIDE_LINKS: [&str; 2] = ["wa.me", "supabase.com"];

pub fn run() {
    let result = tauri::Builder::default()
        // First, so that a second start (also a sign-in link) goes to the open window.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_window(app)
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PendingCallback::default())
        .manage(Updates::default())
        .invoke_handler(tauri::generate_handler![
            commands::kb_save_password,
            commands::kb_delete_password,
            commands::kb_test_login,
            commands::kb_sync_all,
            commands::kb_sync_account,
            commands::heartbeat,
            commands::connection_get,
            commands::connection_save,
            commands::connection_set_supabase,
            commands::app_info,
            commands::app_restart,
            commands::report_ui_error,
            commands::open_sign_in,
            commands::take_auth_callback,
        ])
        .setup(setup)
        .run(tauri::generate_context!());
    if let Err(error) = result {
        tracing::error!(%error, "the app could not start");
        eprintln!("ArkaTasks could not start: {error}");
        std::process::exit(1);
    }
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let data_dir = app.path().app_local_data_dir()?;
    let connection = Arc::new(ConnectionStore::open(&data_dir));
    // Lives as long as the app: dropping it would stop Sentry.
    app.manage(telemetry::start(
        &app.path().app_log_dir()?,
        connection.get().sentry_dsn(),
    ));
    app.manage(services(&connection, config::device_id(&data_dir))?);
    app.manage(connection);

    // The installer registers arkatasks:// links. This covers a copy started without it.
    if let Err(error) = app.deep_link().register(auth_link::SCHEME) {
        tracing::warn!(%error, "could not register sign-in links");
    }
    let handle = app.handle().clone();
    app.deep_link()
        .on_open_url(move |event| receive_links(&handle, &event.urls()));
    if let Ok(Some(links)) = app.deep_link().get_current() {
        receive_links(app.handle(), &links);
    }

    open_window(app)?;
    tauri::async_runtime::spawn(updates::check_and_install(app.handle().clone()));
    Ok(())
}

fn services(connection: &Arc<ConnectionStore>, device_id: String) -> Result<Services, String> {
    let credentials: Arc<dyn CredentialStore> = match SystemCredentialStore::new() {
        Ok(store) => Arc::new(store),
        Err(reason) => Arc::new(UnavailableCredentialStore(reason)),
    };
    let cloud: Arc<dyn CloudApi> = Arc::new(HttpSupabase::new(connection.clone())?);
    let (krossbooking, shortest_gap) = krossbooking_client()?;
    Ok(Services {
        sync: SyncService::new(
            krossbooking.clone(),
            credentials.clone(),
            cloud.clone(),
            shortest_gap,
        ),
        credentials,
        krossbooking,
        cloud,
        device_id,
    })
}

#[cfg(not(feature = "e2e"))]
fn krossbooking_client() -> Result<(Arc<dyn KrossbookingClient>, std::time::Duration), String> {
    // `None`: the request that lists the places is not confirmed yet. See krossbooking.rs.
    let client = HttpKrossbookingClient::new(None)?;
    Ok((Arc::new(client), std::time::Duration::from_secs(60)))
}

/// End-to-end tests: a fake Krossbooking server on this computer and no waiting.
#[cfg(feature = "e2e")]
fn krossbooking_client() -> Result<(Arc<dyn KrossbookingClient>, std::time::Duration), String> {
    use std::time::Duration;
    let server = std::env::var("ARKATASKS_E2E_KROSSBOOKING").map_err(|e| e.to_string())?;
    let retry = krossbooking::RetryPolicy {
        retries: 1,
        first_wait: Duration::from_millis(50),
        longest_wait: Duration::from_millis(50),
        timeout: Duration::from_secs(2),
    };
    let client = HttpKrossbookingClient::for_test_server(
        config::web_url(&server)?,
        retry,
        Some(Box::new(krossbooking::FakeServerPlaces)),
    )?;
    Ok((Arc::new(client), Duration::ZERO))
}

fn open_window(app: &App) -> tauri::Result<()> {
    let handle = app.handle().clone();
    WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App("index.html".into()))
        .title("ArkaTasks")
        .inner_size(1280.0, 820.0)
        .min_inner_size(380.0, 600.0)
        .center()
        // The window only ever shows the app's own pages.
        .on_navigation(is_app_page)
        // WhatsApp and help links ask for a new window: use the normal browser instead.
        .on_new_window(move |url, _features| {
            open_outside(&handle, &url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// `tauri://localhost` or, on Windows, `http://tauri.localhost`.
fn is_app_page(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        // Downloads (PDF, JSON) and the blank start page.
        "blob" | "data" | "about" => true,
        _ => false,
    }
}

fn is_outside_link(url: &Url) -> bool {
    url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|host| OUTSIDE_LINKS.contains(&host))
}

fn open_outside(app: &AppHandle, url: &Url) {
    if !is_outside_link(url) {
        tracing::warn!(host = url.host_str(), "ignored a link");
        return;
    }
    if let Err(error) = open_in_browser(app, url) {
        tracing::warn!(%error, "could not open a link");
    }
}

#[cfg(not(feature = "e2e"))]
fn open_in_browser(_app: &AppHandle, url: &Url) -> Result<(), String> {
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open your browser.".to_owned())
}

/// The tests have no browser: write the address where the test can read it.
#[cfg(feature = "e2e")]
fn open_in_browser(app: &AppHandle, url: &Url) -> Result<(), String> {
    use std::io::Write;
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let mut file = std::fs::File::options()
        .create(true)
        .append(true)
        .open(dir.join("opened-links.txt"))
        .map_err(|e| e.to_string())?;
    writeln!(file, "{url}").map_err(|e| e.to_string())
}

#[cfg(not(feature = "e2e"))]
async fn open_sign_in_page(app: &AppHandle, url: Url) -> Result<(), String> {
    open_in_browser(app, &url)
}

/// The tests have no Google: ask the fake Supabase where it sends the browser, and take that
/// `arkatasks://` link as if Windows had delivered it.
#[cfg(feature = "e2e")]
async fn open_sign_in_page(app: &AppHandle, url: Url) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let reply = client.get(url).send().await.map_err(|e| e.to_string())?;
    let link = reply
        .headers()
        .get("location")
        .and_then(|l| l.to_str().ok());
    let link = Url::parse(link.unwrap_or_default()).map_err(|e| e.to_string())?;
    receive_links(app, &[link]);
    Ok(())
}

/// Takes a sign-in answer from an `arkatasks://` link and tells the web view.
fn receive_links(app: &AppHandle, links: &[Url]) {
    let Some(callback) = links.iter().find_map(AuthCallback::parse) else {
        return;
    };
    app.state::<PendingCallback>().put(callback);
    // The event carries nothing: the page fetches the answer, also when it opens later.
    if let Err(error) = app.emit(AUTH_EVENT, ()) {
        tracing::warn!(%error, "could not hand over the sign-in");
    }
    show_window(app);
}

fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn the_window_shows_only_the_app() {
        assert!(is_app_page(&url("http://tauri.localhost/settings/")));
        assert!(is_app_page(&url("tauri://localhost/")));
        assert!(!is_app_page(&url("https://accounts.google.com/")));
        assert!(!is_app_page(&url("https://tauri.localhost.example.com/")));
        assert!(!is_app_page(&url("file:///C:/Windows/")));
    }

    #[test]
    fn only_known_links_open_in_the_browser() {
        assert!(is_outside_link(&url("https://wa.me/390000000001?text=Hi")));
        assert!(!is_outside_link(&url("http://wa.me/1")));
        assert!(!is_outside_link(&url("https://wa.me.example.com/1")));
        assert!(!is_outside_link(&url("ms-settings:privacy")));
    }
}
