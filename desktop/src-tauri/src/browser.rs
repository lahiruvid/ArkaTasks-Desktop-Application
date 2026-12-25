//! What all windows of the app have in common: they are in English, also on a Windows in
//! Italian. Krossbooking writes its pages and its list in the language of the window.

use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder, Wry};

/// The windows share one browser process, and WebView2 refuses a window with other arguments
/// than the first one. These replace the arguments of the wry library, so the ones it has by
/// itself (src/webview2/mod.rs) come first. British English writes the day before the month.
const ARGUMENTS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
                         --autoplay-policy=no-user-gesture-required \
                         --lang=en-GB --accept-lang=en-GB";

/// For the requests that the app makes itself.
pub const ACCEPT_LANGUAGE: &str = "en-GB,en;q=0.9";

/// Every window starts here.
pub fn window<'a>(
    app: &'a AppHandle,
    label: &str,
    page: WebviewUrl,
) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, page).additional_browser_args(&arguments())
}

#[cfg(not(feature = "e2e"))]
fn arguments() -> String {
    ARGUMENTS.to_owned()
}

/// End-to-end tests on Windows: they reach the window through this port of the web view.
#[cfg(feature = "e2e")]
fn arguments() -> String {
    match std::env::var("ARKATASKS_E2E_DEBUGGING_PORT") {
        Ok(port) => format!("{ARGUMENTS} --remote-debugging-port={port}"),
        Err(_) => ARGUMENTS.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_arguments_are_one_line_without_gaps() {
        assert!(ARGUMENTS
            .split(' ')
            .all(|argument| argument.starts_with("--") && argument.len() > 2));
    }
}
