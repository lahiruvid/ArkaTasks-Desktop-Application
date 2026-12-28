//! ArkaTasks for Windows: the owner web app in a window, plus the Krossbooking sync.

mod auth_link;
mod browser;
mod commands;
mod config;
mod krossbooking;
mod krossbooking_accounts;
mod krossbooking_beds;
mod krossbooking_csv;
mod krossbooking_day;
mod krossbooking_departures;
mod krossbooking_page;
mod krossbooking_report;
mod krossbooking_window;
mod save_files;
mod sign_in_server;
mod supabase;
mod telemetry;
mod updates;

use std::error::Error;
use std::sync::Arc;
use std::time::Duration;

use tauri::webview::NewWindowResponse;
use tauri::{App, AppHandle, Context, Emitter, Manager, RunEvent, WebviewUrl, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;
use url::Url;

use crate::auth_link::{AuthCallback, PendingCallback};
use crate::config::ConnectionStore;
use crate::krossbooking_window::KrossbookingWindow;
use crate::save_files::LastSaved;
use crate::sign_in_server::{SignInServer, WaitingSignIn};
use crate::supabase::Supabase;
use crate::telemetry::Telemetry;
use crate::updates::Updates;

const MAIN_WINDOW: &str = "main";
const AUTH_EVENT: &str = "auth-callback";
const ISSUE_EVENT: &str = "sentry-issue";
const OPEN_TRIES: usize = 10;
const OPEN_AGAIN_AFTER: Duration = Duration::from_millis(500);
/// Links in the app that open in the normal browser. Everything else is ignored.
const OUTSIDE_LINKS: [&str; 3] = ["api.whatsapp.com", "wa.me", "supabase.com"];

pub fn run() {
    let app = tauri::Builder::default()
        // First, so that a second start (also a sign-in link) goes to the open window.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_window(app)
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(PendingCallback::default())
        .manage(WaitingSignIn::default())
        .manage(Updates::default())
        .manage(KrossbookingWindow::default())
        .manage(LastSaved::default())
        .invoke_handler(tauri::generate_handler![
            commands::kb_settings_get,
            commands::kb_account_save,
            commands::kb_account_remove,
            commands::kb_connect,
            commands::kb_sync,
            commands::kb_saved,
            commands::kb_list_received,
            commands::heartbeat,
            commands::connection_get,
            commands::connection_save,
            commands::connection_set_supabase,
            commands::app_info,
            commands::app_restart,
            commands::report_problem,
            commands::replay_settings,
            commands::replay_started,
            commands::send_replay,
            commands::save_files,
            commands::open_saved,
            commands::start_sign_in,
            commands::open_sign_in,
            commands::take_auth_callback,
            commands::finish_sign_in,
        ])
        .setup(setup)
        .build(context());
    match app {
        Ok(app) => app.run(|app, event| {
            if let (RunEvent::Exit, Some(telemetry)) = (event, app.try_state::<Telemetry>()) {
                telemetry.finish();
            }
        }),
        Err(error) => {
            tracing::error!(%error, "the app could not start");
            eprintln!("ArkaTasks could not start: {error}");
            std::process::exit(1);
        }
    }
}

/// The settings of `tauri.conf.json`.
#[cfg(not(feature = "e2e"))]
fn context() -> Context {
    tauri::generate_context!()
}

/// End-to-end tests: with a name of its own the app also has folders of its own. So a test starts
/// with nothing, and never touches the data of an ArkaTasks that is installed here.
#[cfg(feature = "e2e")]
fn context() -> Context {
    let mut context = tauri::generate_context!();
    if let Ok(identifier) = std::env::var("ARKATASKS_E2E_IDENTIFIER") {
        context.config_mut().identifier = identifier;
    }
    context
}

fn setup(app: &mut App) -> Result<(), Box<dyn Error>> {
    let data_dir = app.path().app_local_data_dir()?;
    let connection = Arc::new(ConnectionStore::open(&data_dir));
    let device = config::device_id(&data_dir);
    let handle = app.handle().clone();
    app.manage(telemetry::start(
        &app.path().app_log_dir()?,
        connection.get().sentry_dsn(),
        // Enough to tell the owner's computers apart.
        device.split('-').next().unwrap_or_default(),
        // The recording of the last minute goes to Sentry too.
        move || {
            let _ = handle.emit(ISSUE_EVENT, ());
        },
    ));
    if let Some(detail) = &connection.problem {
        tracing::error!(tags.step = "settings", detail, "Settings file not readable");
    }
    krossbooking_accounts::delete_old_sessions(&data_dir, &connection.get().accounts());
    app.manage(Supabase::new(connection.clone(), device)?);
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

    open_window_patiently(app)?;
    tauri::async_runtime::spawn(updates::check_and_install(app.handle().clone()));
    Ok(())
}

/// Right after an update, the browser process of the old version can still be there. When its
/// arguments were others (`browser.rs`), no window opens until it has ended.
fn open_window_patiently(app: &App) -> tauri::Result<()> {
    for _ in 1..OPEN_TRIES {
        match open_window(app) {
            Err(error) => tracing::warn!(%error, "the window did not open yet"),
            opened => return opened,
        }
        std::thread::sleep(OPEN_AGAIN_AFTER);
    }
    open_window(app)
}

fn open_window(app: &App) -> tauri::Result<()> {
    let handle = app.handle().clone();
    let window = browser::window(
        app.handle(),
        MAIN_WINDOW,
        WebviewUrl::App("index.html".into()),
    )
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
    // An open Krossbooking window must not keep the app running.
    let handle = app.handle().clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            handle.exit(0);
        }
    });
    Ok(())
}

/// `tauri://localhost` or, on Windows, `http://tauri.localhost`.
fn is_app_page(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        // The blank start page.
        "about" => true,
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

/// The tests have no Google and no browser: go where the fake Supabase sends the browser, and
/// keep the page that the tab shows at the end.
#[cfg(feature = "e2e")]
async fn open_sign_in_page(app: &AppHandle, url: Url) -> Result<(), String> {
    let page = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let page = page.join("sign-in-tab.html");
    let tab = reqwest::get(url);
    // As in a real browser, the app does not wait for the tab.
    tauri::async_runtime::spawn(async move {
        let text = match tab.await {
            Ok(reply) => reply.text().await.unwrap_or_default(),
            Err(error) => error.to_string(),
        };
        let _ = std::fs::write(page, text);
    });
    Ok(())
}

/// Opens the address where the browser brings the answer of a sign-in, and waits there in the
/// background.
async fn wait_for_browser(app: &AppHandle) -> String {
    let Some(server) = SignInServer::open().await else {
        tracing::warn!("no free port for the sign-in, it comes back through a link");
        return auth_link::deep_link();
    };
    let address = server.address.to_string();
    let is_signed_in = app.state::<WaitingSignIn>().wait();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let hand_over = |answer| hand_over(&app, answer);
        if server.run(hand_over, is_signed_in).await {
            show_window(&app);
        }
    });
    address
}

/// Takes a sign-in answer from an `arkatasks://` link.
fn receive_links(app: &AppHandle, links: &[Url]) {
    if let Some(callback) = links.iter().find_map(AuthCallback::parse) {
        hand_over(app, callback);
        show_window(app);
    }
}

/// Tells the web view that there is a sign-in answer.
fn hand_over(app: &AppHandle, callback: AuthCallback) {
    app.state::<PendingCallback>().put(callback);
    // The event carries nothing: the page fetches the answer, also when it opens later.
    if let Err(error) = app.emit(AUTH_EVENT, ()) {
        tracing::warn!(%error, "could not hand over the sign-in");
    }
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
        assert!(!is_app_page(&url("data:text/html,x")));
    }

    #[test]
    fn only_known_links_open_in_the_browser() {
        assert!(is_outside_link(&url("https://wa.me/390000000001")));
        let chat = "https://api.whatsapp.com/send?phone=390000000001&text=Hi";
        assert!(is_outside_link(&url(chat)));
        assert!(!is_outside_link(&url("https://whatsapp.com/")));
        assert!(!is_outside_link(&url("http://wa.me/1")));
        assert!(!is_outside_link(&url("https://wa.me.example.com/1")));
        assert!(!is_outside_link(&url("ms-settings:privacy")));
    }
}
