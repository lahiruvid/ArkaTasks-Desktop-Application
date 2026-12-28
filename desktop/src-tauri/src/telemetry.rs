//! Log file and Sentry. Every line of this app goes to both, and an error is also an issue in
//! Sentry. Neither may ever hold a password, token, cookie or guest data.
//!
//! The web view records the screen for Sentry (session replay, see `replay.ts`), with all text
//! hidden. It may not reach Sentry itself, so its recordings are sent from here.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sentry::integrations::tracing::{BreadcrumbLayer, ErrorLayer, LogLayer, SpanLayer};
use sentry::protocol::{Context, Event, Log, Value};
use sentry::{ClientInitGuard, ClientOptions, Envelope};
use serde::{Deserialize, Serialize};
use tracing::{Level, Metadata, Subscriber};
use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::filter::filter_fn;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::registry::LookupSpan;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer};

use crate::supabase::APP_VERSION;

/// One in twenty syncs is sent as a timing trace.
const TRACE_SAMPLE_RATE: f32 = 0.05;
/// Sentry takes no bigger recordings.
const LARGEST_RECORDING: usize = 20_000_000;
const LONGEST_TITLE: usize = 120;
const LONGEST_DETAIL: usize = 1_500;
/// The window closes at once. What is still on its way to Sentry gets this long.
const LONGEST_FAREWELL: Duration = Duration::from_secs(2);

/// Lives as long as the app: dropping it stops Sentry.
#[derive(Default)]
pub struct Telemetry(Option<SentryProject>);

struct SentryProject {
    _guard: ClientInitGuard,
    dsn: String,
    replay: CurrentReplay,
}

/// The number of the recording that runs in the web view, so that an issue can link to it.
#[derive(Clone, Default)]
struct CurrentReplay(Arc<Mutex<Option<String>>>);

impl CurrentReplay {
    fn get(&self) -> Option<String> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn set(&self, id: String) {
        let is_id = id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit());
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = is_id.then_some(id);
    }
}

/// What the web view needs to record.
#[derive(Debug, Serialize)]
pub struct ReplaySettings {
    dsn: String,
    release: String,
}

impl Telemetry {
    /// `None`: there is no DSN, so nothing is recorded.
    pub fn replay_settings(&self) -> Option<ReplaySettings> {
        self.0.as_ref().map(|sentry| ReplaySettings {
            dsn: sentry.dsn.clone(),
            release: release(),
        })
    }

    pub fn set_replay(&self, id: String) {
        if let Some(sentry) = &self.0 {
            sentry.replay.set(id);
        }
    }

    /// Sends what is still waiting, before the app ends.
    pub fn finish(&self) {
        if let Some(client) = sentry::Hub::main().client() {
            client.flush(Some(LONGEST_FAREWELL));
        }
    }

    /// Passes a recording on to Sentry as it is.
    pub fn send_recording(&self, recording: Vec<u8>) -> Result<(), String> {
        if recording.len() > LARGEST_RECORDING {
            return Err("The recording is too big.".into());
        }
        let client = sentry::Hub::current().client().filter(|c| c.is_enabled());
        let client = client.ok_or("Sentry is off.")?;
        client.send_envelope(Envelope::from_bytes_raw(recording).map_err(|e| e.to_string())?);
        Ok(())
    }
}

/// Starts Sentry (when there is a DSN) and the log file. `device`: a random name for this
/// computer, to tell two computers apart. `on_issue` runs after every issue.
pub fn start(
    log_dir: &Path,
    dsn: Option<&str>,
    device: &str,
    on_issue: impl Fn() + Send + Sync + 'static,
) -> Telemetry {
    let replay = CurrentReplay::default();
    let sentry = dsn
        .filter(|dsn| dsn.parse::<sentry::types::Dsn>().is_ok())
        .map(|dsn| SentryProject {
            _guard: sentry::init(options(device, replay.clone(), on_issue).dsn(dsn)),
            dsn: dsn.to_owned(),
            replay,
        });
    sentry::configure_scope(|scope| scope.set_tag("app_version", APP_VERSION));

    let file = RollingFileAppender::builder()
        .rotation(Rotation::DAILY)
        .max_log_files(7)
        .filename_prefix("arkatasks")
        .filename_suffix("log")
        .build(log_dir)
        .ok();
    // Libraries can log whole requests at lower levels.
    let filter = EnvFilter::new("warn,arkatasks_desktop=info");
    let result = tracing_subscriber::registry()
        .with(filter)
        .with(file.map(|file| {
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_writer(Mutex::new(file))
        }))
        .with(sentry_layers())
        .try_init();
    if result.is_err() {
        eprintln!("logging was already started");
    }
    tracing::info!(
        version = APP_VERSION,
        sentry = sentry.is_some(),
        "app started"
    );
    Telemetry(sentry)
}

fn release() -> String {
    format!("arkatasks-desktop@{APP_VERSION}")
}

fn options(
    device: &str,
    replay: CurrentReplay,
    on_issue: impl Fn() + Send + Sync + 'static,
) -> ClientOptions {
    let device = device.to_owned();
    ClientOptions::default()
        .release(release())
        // Instead of the computer's own name.
        .server_name(device.clone())
        .traces_sample_rate(TRACE_SAMPLE_RATE)
        .send_default_pii(false)
        .before_send(move |event| {
            let mut event = clean_event(event);
            event.server_name = Some(device.clone().into());
            if let Some(id) = replay.get() {
                event.tags.insert("replayId".into(), id);
            }
            on_issue();
            Some(event)
        })
        .before_send_log(|log| Some(clean_log(log)))
}

/// Every line is a log in Sentry. An error of this app is also an issue, and the lines before it
/// are its history.
fn sentry_layers<S>() -> impl Layer<S>
where
    S: Subscriber + for<'a> LookupSpan<'a>,
{
    SpanLayer::new()
        .and_then(BreadcrumbLayer::new().with_filter(filter_fn(|line| !is_issue(line))))
        .and_then(ErrorLayer::new().with_filter(filter_fn(is_issue)))
        .and_then(LogLayer::new())
}

/// Libraries call many things an error that this app handles, and then it says so itself.
fn is_issue(line: &Metadata<'_>) -> bool {
    *line.level() == Level::ERROR && line.target().starts_with("arkatasks_desktop")
}

/// What the web view was doing when something went wrong. Krossbooking has its own steps, see
/// `krossbooking_report.rs`.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Activity {
    Screen,
    SignIn,
    Supabase,
    Heartbeat,
    /// The copy of the owner's data on this computer.
    Data,
    Pdf,
    Backup,
    Settings,
    Replay,
}

impl Activity {
    fn name(self) -> &'static str {
        match self {
            Self::Screen => "screen",
            Self::SignIn => "sign-in",
            Self::Supabase => "supabase",
            Self::Heartbeat => "heartbeat",
            Self::Data => "data",
            Self::Pdf => "pdf",
            Self::Backup => "backup",
            Self::Settings => "settings",
            Self::Replay => "replay",
        }
    }
}

/// Something that went wrong in the web view.
#[derive(Debug, Deserialize)]
pub struct Problem {
    step: Activity,
    /// The same words every time, so that Sentry has one issue for it.
    title: String,
    /// What a server or a library said about it.
    detail: String,
    /// How often it came again since it was last reported.
    repeated: u32,
}

pub fn report(problem: &Problem) {
    let cut = |text: &str, length| scrub(&text.chars().take(length).collect::<String>());
    tracing::error!(
        tags.step = problem.step.name(),
        detail = cut(&problem.detail, LONGEST_DETAIL),
        repeated = problem.repeated,
        "{}",
        cut(&problem.title, LONGEST_TITLE)
    );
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
        scrub_fields(crumb.data.iter_mut());
    }
    for context in event.contexts.values_mut() {
        if let Context::Other(fields) = context {
            scrub_fields(fields.iter_mut());
        }
    }
    event.tags.values_mut().for_each(|tag| *tag = scrub(tag));
    scrub_fields(event.extra.iter_mut());
    event
}

fn clean_log(mut log: Log) -> Log {
    log.body = scrub(&log.body);
    log.attributes = log
        .attributes
        .into_iter()
        .map(|(name, mut attribute)| {
            // The same name as the tag of an issue has.
            let name = name.trim_start_matches("tags.").to_owned();
            scrub_field(&name, &mut attribute.0);
            (name, attribute)
        })
        .collect();
    log
}

fn scrub_fields<'a>(fields: impl Iterator<Item = (&'a String, &'a mut Value)>) {
    fields.for_each(|(name, value)| scrub_field(name, value));
}

fn scrub_field(name: &str, value: &mut Value) {
    if is_secret_name(name) {
        *value = Value::String(HIDDEN.into());
        return;
    }
    match value {
        Value::String(text) => *text = scrub(text),
        Value::Array(items) => items.iter_mut().for_each(|item| scrub_field("", item)),
        Value::Object(fields) => scrub_fields(fields.iter_mut()),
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

/// `2026-12-24`: it has as many digits as a phone number.
fn is_date(word: &str) -> bool {
    word.len() == 10
        && word.bytes().enumerate().all(|(i, byte)| match i {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        })
}

/// Not `arkatasks-desktop@1.0.5`, which is a version.
fn is_email(word: &str) -> bool {
    word.split_once('@')
        .is_some_and(|(_, server)| server.chars().any(char::is_alphabetic))
}

/// A word and the separators after it.
struct Piece<'a> {
    word: &'a str,
    end: &'a str,
}

fn is_separator(c: char) -> bool {
    c.is_whitespace() || "\"'=,;&?(){}[]<>".contains(c)
}

fn pieces(text: &str) -> Vec<Piece<'_>> {
    text.split_inclusive(is_separator)
        .map(|piece| {
            let word = piece.trim_end_matches(is_separator);
            Piece {
                word,
                end: &piece[word.len()..],
            }
        })
        .collect()
}

fn digits_in(word: &str) -> usize {
    word.chars().filter(char::is_ascii_digit).count()
}

/// The fewest digits of a phone number.
const PHONE_DIGITS: usize = 8;

/// How many pieces a phone number at the start of these pieces takes. Zero: there is none. Its
/// groups of digits can have spaces, brackets and dashes between them: `+39 (000) 000-0099`.
fn phone_length(pieces: &[Piece]) -> usize {
    let (mut digits, mut groups, mut length) = (0, 0, 0);
    for (i, Piece { word, end }) in pieces.iter().enumerate() {
        let is_part = word
            .chars()
            .all(|c| c.is_ascii_digit() || "+-./".contains(c));
        if !is_part || is_date(word) {
            break;
        }
        let in_word = digits_in(word);
        if i == 0 && in_word == 0 {
            break;
        }
        digits += in_word;
        groups += usize::from(in_word > 0);
        // Not a row of single digits.
        if in_word > 0 && digits >= PHONE_DIGITS && digits >= 2 * groups {
            length = i + 1;
        }
        let goes_on = |c: char| (c.is_whitespace() && c != '\n') || "()".contains(c);
        if !end.chars().all(goes_on) {
            break;
        }
    }
    length
}

/// A long number inside a word, such as the phone number in `https://wa.me/390000000099`.
fn hide_long_numbers(word: &str) -> String {
    let mut out = String::with_capacity(word.len());
    let mut rest = word;
    while let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
        let number = rest[start..]
            .find(|c: char| !c.is_ascii_digit())
            .map_or(&rest[start..], |length| &rest[start..start + length]);
        out.push_str(&rest[..start]);
        out.push_str(if number.len() >= PHONE_DIGITS {
            HIDDEN
        } else {
            number
        });
        rest = &rest[start + number.len()..];
    }
    out.push_str(rest);
    out
}

fn is_token(word: &str) -> bool {
    word.starts_with("eyJ")
        || (word.len() >= 32
            && digits_in(word) > 0
            && word
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.~+/".contains(c)))
}

/// Hides emails, phone numbers, tokens, and whatever follows a word such as "password".
pub fn scrub(text: &str) -> String {
    let pieces = pieces(text);
    let mut out = String::with_capacity(text.len());
    let mut hide_next = false;
    let mut at = 0;
    while let Some(Piece { word, end }) = pieces.get(at) {
        if word.is_empty() || *word == ":" {
            out.push_str(word);
            out.push_str(end);
            at += 1;
            continue;
        }
        let bare = word.trim_end_matches(':');
        let secret_name = is_secret_name(bare) && bare.len() <= 24;
        let phone = phone_length(&pieces[at..]);
        if !secret_name && (hide_next || phone > 0 || is_email(word) || is_token(word)) {
            out.push_str(HIDDEN);
        } else {
            out.push_str(&hide_long_numbers(word));
        }
        hide_next = secret_name;
        at += phone.max(1);
        out.push_str(pieces[at - 1].end);
    }
    out
}

/// For the tests of every module that reports something.
#[cfg(test)]
pub mod testing {
    use super::*;
    use sentry::protocol::{EnvelopeItem, ItemContainer};

    /// What Sentry gets, with the same layers and checks as in the app.
    #[derive(Default)]
    pub struct Sent {
        pub issues: Vec<Event<'static>>,
        pub logs: Vec<Log>,
    }

    pub fn sent(run: impl FnOnce()) -> Sent {
        sent_with(CurrentReplay::default(), || {}, run)
    }

    pub(super) fn sent_with(
        replay: CurrentReplay,
        on_issue: impl Fn() + Send + Sync + 'static,
        run: impl FnOnce(),
    ) -> Sent {
        let lines = tracing_subscriber::registry().with(sentry_layers());
        let envelopes = sentry::test::with_captured_envelopes_options(
            || tracing::subscriber::with_default(lines, run),
            options("device-1", replay, on_issue),
        );
        let mut sent = Sent::default();
        for item in envelopes.into_iter().flat_map(Envelope::into_items) {
            match item {
                EnvelopeItem::Event(event) => sent.issues.push(*event),
                EnvelopeItem::ItemContainer(ItemContainer::Logs(logs)) => sent.logs.extend(logs),
                _ => {}
            }
        }
        sent
    }

    pub fn title<'a>(issue: &'a Event<'_>) -> &'a str {
        issue.message.as_deref().unwrap_or_default()
    }

    pub fn tag<'a>(issue: &'a Event<'_>, name: &str) -> &'a str {
        issue.tags.get(name).map_or("", String::as_str)
    }

    /// What the line said about the issue, next to its title and tags.
    pub fn fact(issue: &Event<'_>, name: &str) -> Value {
        match issue.contexts.get("Rust Tracing Fields") {
            Some(Context::Other(fields)) => fields.get(name).cloned().unwrap_or_default(),
            _ => Value::Null,
        }
    }

    pub fn attribute(log: &Log, name: &str) -> Value {
        log.attributes
            .get(name)
            .map(|attribute| attribute.0.clone())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn hides_secrets_and_personal_data() {
        for (text, secret) in [
            ("login failed password=hunter22 for x", "hunter22"),
            (r#"{"password": "hunter22"}"#, "hunter22"),
            ("Authorization: Bearer abc.def", "abc.def"),
            ("jwt eyJhbGciOi.J9.x ended", "eyJhbGciOi"),
            ("mail owner@example.com now", "owner@example.com"),
            ("call +390000000099", "390000000099"),
            ("call 39-0000-0099", "39-0000-0099"),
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
    fn hides_a_phone_number_however_it_is_written() {
        for number in [
            "390000000099",
            "+390000000099",
            "+39 000 000 0099",
            "0039 000 0000099",
            "(+39) 000 000 0099",
            "000 0000099",
            "000 000 0099",
            "(000) 000-0099",
            "000-000-0099",
            "000.000.0099",
            "000/0000099",
            "00 00 00 00 99",
        ] {
            for text in [
                format!("call {number} now"),
                format!("{{\"phone\":\"{number}\"}}"),
                format!("on 2026-12-24 {number}, 3 rooms"),
                number.to_owned(),
            ] {
                let clean = scrub(&text);
                let left = clean.replace("2026-12-24", "").replace("3 rooms", "");
                assert!(
                    !left.contains(|c: char| c.is_ascii_digit()),
                    "{text} -> {clean}"
                );
                assert!(clean.contains(HIDDEN), "{text} -> {clean}");
            }
        }
        for word in [
            "wa.me/390000000099",
            "https://api.whatsapp.com/send?phone=390000000099&text=Hi",
            "tel:390000000099",
            "p390000000099.jpg",
        ] {
            let clean = scrub(word);
            assert!(clean.contains(HIDDEN) && !clean.contains("0099"), "{clean}");
        }
        // What stands around it is still there.
        assert_eq!(
            scrub("WhatsApp to +39 000 000 0099 on 2026-12-24 failed"),
            "WhatsApp to [hidden] on 2026-12-24 failed"
        );
    }

    #[test]
    fn keeps_ordinary_text_readable() {
        for text in [
            "Krossbooking has a problem right now (HTTP 502). Try again later.",
            "2026-12-24, 2026-12-25",
            "2026-12-24 2026-12-25 10:30",
            "28 rooms in 2500 ms (HTTP 200)",
            "row 1 2 3 4 5 6 7 8 9",
            "arkatasks-desktop@1.0.5",
            "TotalsDiffer { on_page: Totals { rooms: 4, guests: 12 } }",
            "ID;Ora Checkout;Camera;Indirizzo;Prossimo Checkin;Ospiti Pros. IN",
        ] {
            assert_eq!(scrub(text), text);
        }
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
            data: [("password".to_owned(), Value::from("x1"))].into(),
            ..Default::default()
        });
        event.extra.insert(
            "reply".into(),
            serde_json::json!({ "cookie": "c1", "ok": "yes" }),
        );
        event.tags.insert("account".into(), "me@example.com".into());
        let fields = [("detail".to_owned(), Value::from("secret=s3cr3t"))];
        event
            .contexts
            .insert("fields".into(), Context::Other(fields.into()));
        let clean = format!("{:?}", clean_event(event));
        for gone in [
            "OWNERS-LAPTOP",
            "abcdef",
            "owner@example.com",
            "\"x1\"",
            "\"c1\"",
            "me@example.com",
            "s3cr3t",
        ] {
            assert!(!clean.contains(gone), "{gone} in {clean}");
        }
        assert!(clean.contains("yes"));
    }

    #[test]
    fn an_error_is_an_issue_and_every_line_is_a_log() {
        let Sent { issues, logs } = sent(|| {
            tracing::info!(rows = 3, "list read");
            tracing::warn!(target: "some_library", "slow");
            tracing::error!(target: "some_library", "not our words");
            tracing::error!(tags.step = "csv-read", rows = 3, "it failed");
        });
        let [issue] = issues.as_slice() else {
            panic!("{issues:?}");
        };
        assert_eq!(
            (title(issue), tag(issue, "step")),
            ("it failed", "csv-read")
        );
        assert_eq!(fact(issue, "rows"), 3);
        assert_eq!(issue.release.as_deref(), Some(release().as_str()));
        assert_eq!(issue.server_name.as_deref(), Some("device-1"));
        let history = issue.breadcrumbs.iter().map(|c| c.message.as_deref());
        assert_eq!(
            history.collect::<Vec<_>>(),
            [Some("list read"), Some("slow"), Some("not our words")]
        );
        let bodies = logs.iter().map(|log| log.body.as_str());
        assert_eq!(
            bodies.collect::<Vec<_>>(),
            ["list read", "slow", "not our words", "it failed"]
        );
        assert_eq!(attribute(&logs[0], "rows"), 3);
        assert_eq!(attribute(&logs[3], "step"), "csv-read");
        assert_eq!(attribute(&logs[3], "sentry.release"), release());
    }

    #[test]
    fn a_log_is_cleaned_too() {
        let Sent { logs, .. } = sent(|| {
            tracing::info!(password = "p1", from = "owner@example.com", "token=s3cr3t");
        });
        let clean = format!("{logs:?}");
        for gone in ["p1", "owner@example.com", "s3cr3t"] {
            assert!(!clean.contains(gone), "{gone} in {clean}");
        }
    }

    #[test]
    fn an_issue_links_to_the_recording_and_the_web_view_hears_of_it() {
        let id = "0123456789abcdef0123456789abcdef";
        let count = Arc::new(AtomicUsize::new(0));
        let issues = |replay: &str| {
            let current = CurrentReplay::default();
            current.set(replay.into());
            let count = count.clone();
            let on_issue = move || {
                count.fetch_add(1, Ordering::Relaxed);
            };
            sent_with(current, on_issue, || {
                tracing::info!("fine");
                tracing::error!("broken");
            })
            .issues
        };
        assert_eq!(tag(&issues(id)[0], "replayId"), id);
        assert_eq!(count.load(Ordering::Relaxed), 1);
        for wrong in ["", "short", "<script>alert(1)</script>0000000"] {
            assert!(!issues(wrong)[0].tags.contains_key("replayId"));
        }
    }

    #[test]
    fn a_problem_of_the_web_view_is_an_issue_with_its_step() {
        let problem = |detail: &str| {
            serde_json::from_value::<Problem>(serde_json::json!({
                "step": "sign-in",
                "title": "Google sign-in: not finished",
                "detail": detail,
                "repeated": 2,
            }))
            .unwrap()
        };
        let long = "no answer ".repeat(1_000);
        let Sent { issues, .. } = sent(|| {
            report(&problem("for owner@example.com"));
            report(&problem(&long));
        });
        assert_eq!(issues.len(), 2);
        assert_eq!(title(&issues[0]), "Google sign-in: not finished");
        assert_eq!(tag(&issues[0], "step"), "sign-in");
        assert_eq!(fact(&issues[0], "detail"), "for [hidden]");
        assert_eq!(fact(&issues[0], "repeated"), 2);
        let detail = fact(&issues[1], "detail");
        assert_eq!(detail.as_str().unwrap().len(), LONGEST_DETAIL);
    }

    #[test]
    fn a_recording_is_passed_on_as_it_is() {
        let recording = b"{}\n{\"type\":\"replay_event\"}\n{}\n".to_vec();
        let telemetry = Telemetry::default();
        let envelopes = sentry::test::with_captured_envelopes(|| {
            telemetry.send_recording(recording.clone()).unwrap();
            let too_big = vec![b' '; LARGEST_RECORDING + 1];
            assert!(telemetry.send_recording(too_big).is_err());
        });
        let [envelope] = envelopes.as_slice() else {
            panic!("{envelopes:?}");
        };
        let mut sent = Vec::new();
        envelope.to_writer(&mut sent).unwrap();
        assert_eq!(sent, recording);
        // Without a DSN there is no Sentry, and nothing asks the web view to record.
        assert!(telemetry.send_recording(recording).is_err());
        assert!(telemetry.replay_settings().is_none());
    }
}
