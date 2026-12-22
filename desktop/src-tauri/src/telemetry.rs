//! Log file and crash reports. Neither may ever hold a password, token, cookie or guest data.

use std::path::Path;
use std::sync::Mutex;

use sentry::integrations::tracing::{BreadcrumbLayer, ErrorLayer, SpanLayer};
use sentry::protocol::{Event, Value};
use sentry::{ClientInitGuard, ClientOptions};
use tracing::Level;
use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::filter::{filter_fn, LevelFilter};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer};

use crate::supabase::APP_VERSION;

/// One in twenty syncs is sent as a timing trace.
const TRACE_SAMPLE_RATE: f32 = 0.05;

/// Starts Sentry (when there is a DSN) and the log file. Keep the guard until the app ends.
pub fn start(log_dir: &Path, dsn: Option<&str>) -> Option<ClientInitGuard> {
    let guard = dsn
        .filter(|dsn| dsn.parse::<sentry::types::Dsn>().is_ok())
        .map(|dsn| {
            let options = ClientOptions::default()
                .dsn(dsn)
                .release(format!("arkatasks-desktop@{APP_VERSION}"))
                // Instead of the computer's name.
                .server_name("desktop")
                .traces_sample_rate(TRACE_SAMPLE_RATE)
                .send_default_pii(false)
                .before_send(|event| Some(clean_event(event)));
            let guard = sentry::init(options);
            sentry::configure_scope(|scope| scope.set_tag("app_version", APP_VERSION));
            guard
        });

    let file = RollingFileAppender::builder()
        .rotation(Rotation::DAILY)
        .max_log_files(7)
        .filename_prefix("arkatasks")
        .filename_suffix("log")
        .build(log_dir)
        .ok();
    // Only this app's own lines. Libraries can log whole requests at lower levels.
    let filter = EnvFilter::new("warn,arkatasks_desktop=info");
    let result = tracing_subscriber::registry()
        .with(filter)
        .with(file.map(|file| {
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_writer(Mutex::new(file))
        }))
        .with(SpanLayer::new())
        .with(BreadcrumbLayer::new().with_filter(filter_fn(|line| *line.level() != Level::ERROR)))
        .with(ErrorLayer::new().with_filter(LevelFilter::ERROR))
        .try_init();
    if result.is_err() {
        eprintln!("logging was already started");
    }
    guard
}

/// Last check before an event leaves the computer.
fn clean_event(mut event: Event<'static>) -> Event<'static> {
    event.server_name = None; // the computer's name
    event.user = None;
    event.request = None;
    event.message = event.message.map(|text| scrub(&text));
    if let Some(entry) = &mut event.logentry {
        entry.message = scrub(&entry.message);
        entry.params.clear();
    }
    for exception in event.exception.iter_mut() {
        exception.value = exception.value.take().map(|text| scrub(&text));
    }
    for crumb in event.breadcrumbs.iter_mut() {
        crumb.message = crumb.message.take().map(|text| scrub(&text));
        crumb.data.values_mut().for_each(scrub_value);
    }
    event.extra.values_mut().for_each(scrub_value);
    event
}

fn scrub_value(value: &mut Value) {
    match value {
        Value::String(text) => *text = scrub(text),
        Value::Array(items) => items.iter_mut().for_each(scrub_value),
        Value::Object(fields) => {
            for (name, value) in fields.iter_mut() {
                if is_secret_name(name) {
                    *value = Value::String(HIDDEN.into());
                } else {
                    scrub_value(value);
                }
            }
        }
        _ => {}
    }
}

const HIDDEN: &str = "[hidden]";

fn is_secret_name(name: &str) -> bool {
    let name = name.to_lowercase();
    [
        "password",
        "passwd",
        "token",
        "secret",
        "cookie",
        "authorization",
        "bearer",
        "apikey",
        "api_key",
    ]
    .iter()
    .any(|word| name.contains(word))
}

/// Hides emails, phone numbers, tokens, and whatever follows a word such as "password".
pub fn scrub(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut hide_next = false;
    for piece in text.split_inclusive(|c: char| c.is_whitespace() || "\"'=,;&?(){}[]<>".contains(c))
    {
        let word =
            piece.trim_end_matches(|c: char| c.is_whitespace() || "\"'=,;&?(){}[]<>".contains(c));
        let end = &piece[word.len()..];
        if word.is_empty() || word == ":" {
            out.push_str(piece);
            continue;
        }
        let bare = word.trim_end_matches(':');
        let secret_name = is_secret_name(bare) && bare.len() <= 24;
        let digits = word.chars().filter(char::is_ascii_digit).count();
        let phone = digits >= 8
            && word
                .chars()
                .all(|c| c.is_ascii_digit() || "+-./".contains(c));
        let token = word.starts_with("eyJ")
            || (word.len() >= 32
                && digits > 0
                && word
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.~+/".contains(c)));
        if !secret_name && (hide_next || word.contains('@') || phone || token) {
            out.push_str(HIDDEN);
        } else {
            out.push_str(word);
        }
        hide_next = secret_name;
        out.push_str(end);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_secrets_and_personal_data() {
        for (text, secret) in [
            ("login failed password=hunter22 for x", "hunter22"),
            (r#"{"password": "hunter22"}"#, "hunter22"),
            ("Authorization: Bearer abc.def", "abc.def"),
            ("jwt eyJhbGciOi.J9.x ended", "eyJhbGciOi"),
            ("mail owner@example.com now", "owner@example.com"),
            ("call +390000000099", "390000000099"),
            (
                "key 0123456789abcdef0123456789abcdef",
                "0123456789abcdef0123456789abcdef",
            ),
        ] {
            let clean = scrub(text);
            assert!(!clean.contains(secret), "{clean}");
            assert!(clean.contains(HIDDEN), "{clean}");
        }
    }

    #[test]
    fn keeps_ordinary_text_readable() {
        let text = "Krossbooking has a problem right now (HTTP 502). Try again later.";
        assert_eq!(scrub(text), text);
    }

    #[test]
    fn an_event_leaves_without_computer_name_user_or_secrets() {
        let mut event = Event {
            server_name: Some("OWNERS-LAPTOP".into()),
            message: Some("token=abcdef".into()),
            ..Default::default()
        };
        event.breadcrumbs.values.push(sentry::Breadcrumb {
            message: Some("for owner@example.com".into()),
            data: [("password".to_owned(), Value::from("x"))].into(),
            ..Default::default()
        });
        event.extra.insert(
            "reply".into(),
            serde_json::json!({ "cookie": "c1", "ok": "yes" }),
        );
        let clean = format!("{:?}", clean_event(event));
        for gone in ["OWNERS-LAPTOP", "abcdef", "owner@example.com", "\"c1\""] {
            assert!(!clean.contains(gone), "{gone} in {clean}");
        }
        assert!(clean.contains("yes"));
    }
}
