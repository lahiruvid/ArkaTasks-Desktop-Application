//! The sync service against a fake Krossbooking server and a real Postgres with
//! `supabase/schema.sql`. The Postgres tests are ignored by default; run them with
//! `ARKATASKS_TEST_DATABASE_URL=postgres://postgres@localhost cargo test -- --include-ignored`.

use std::collections::VecDeque;
use std::io::Write;

use async_trait::async_trait;
use secrecy::SecretString;
use serde_json::json;
use tokio_postgres::NoTls;
use url::Url;
use wiremock::matchers::{header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::*;
use crate::credentials::fake::MemoryCredentialStore;
use crate::krossbooking::{FakeServerPlaces, HttpKrossbookingClient, KbBed, RetryPolicy, Token};
use crate::mapping::PlaceRow;
use crate::supabase::{explain_code, APP_VERSION};

const PASSWORD: &str = "fake-password-7f3a";

fn admin() -> AccessToken {
    AccessToken::new("admin-jwt-5c21".into())
}

fn place(id: &str, name: &str, single: u32, double: u32) -> KbProperty {
    KbProperty {
        id: id.into(),
        name: name.into(),
        beds: vec![
            KbBed {
                kind: "single".into(),
                count: single,
            },
            KbBed {
                kind: "double".into(),
                count: double,
            },
        ],
        size: None,
    }
}

// ------------------------------------------------------------------ fakes

/// Answers from a list, one per call, and counts the logins.
#[derive(Default)]
struct FakeKrossbookingClient {
    logins: Mutex<VecDeque<Result<(), KbError>>>,
    lists: Mutex<VecDeque<Result<Vec<KbProperty>, KbError>>>,
    login_count: Mutex<u32>,
}

impl FakeKrossbookingClient {
    fn with(
        logins: Vec<Result<(), KbError>>,
        lists: Vec<Result<Vec<KbProperty>, KbError>>,
    ) -> Arc<Self> {
        Arc::new(Self {
            logins: Mutex::new(logins.into()),
            lists: Mutex::new(lists.into()),
            login_count: Mutex::default(),
        })
    }
}

#[async_trait]
impl KrossbookingClient for FakeKrossbookingClient {
    async fn login(&self, _login: &Login) -> Result<Token, KbError> {
        *self.login_count.lock().unwrap() += 1;
        let answer = self.logins.lock().unwrap().pop_front().unwrap_or(Ok(()));
        answer.map(|()| Token::new("session"))
    }
    async fn list_properties(
        &self,
        _hotel: &HotelId,
        _token: &Token,
    ) -> Result<Vec<KbProperty>, KbError> {
        let next = self.lists.lock().unwrap().pop_front();
        next.unwrap_or(Err(KbError::Unreachable))
    }
}

/// Remembers what it was asked to save.
#[derive(Default)]
struct FakeCloud {
    accounts: Vec<Account>,
    saved: Mutex<Vec<(Uuid, Vec<PlaceRow>)>>,
    errors: Mutex<Vec<(Uuid, String)>>,
    refuse_save: bool,
}

#[async_trait]
impl CloudApi for FakeCloud {
    async fn enabled_accounts(&self, _: &AccessToken) -> Result<Vec<Account>, CloudError> {
        Ok(self.accounts.clone())
    }
    async fn account(&self, _: &AccessToken, id: Uuid) -> Result<Account, CloudError> {
        let found = self.accounts.iter().find(|a| a.id == id).cloned();
        found.ok_or(CloudError::Refused)
    }
    async fn apply_sync(
        &self,
        _: &AccessToken,
        account: Uuid,
        rows: &[PlaceRow],
        _: &Started,
    ) -> Result<SyncCounts, CloudError> {
        if self.refuse_save {
            return Err(CloudError::NotSaved);
        }
        self.saved.lock().unwrap().push((account, rows.to_vec()));
        Ok(SyncCounts {
            found: rows.len() as u32,
            ..Default::default()
        })
    }
    async fn report_error(
        &self,
        _: &AccessToken,
        account: Uuid,
        message: &str,
        _: &Started,
    ) -> Result<(), CloudError> {
        let mut errors = self.errors.lock().unwrap();
        errors.push((account, message.to_owned()));
        Ok(())
    }
    async fn heartbeat(&self, _: &AccessToken, _: &str) -> Result<(), CloudError> {
        Ok(())
    }
}

fn account(label: &str) -> Account {
    Account {
        id: Uuid::new_v4(),
        label: label.into(),
        hotel_id: "demo-hotel".into(),
        username: "sub1".into(),
    }
}

fn service(
    krossbooking: Arc<dyn KrossbookingClient>,
    cloud: Arc<dyn CloudApi>,
    with_password: &[Uuid],
    gap: Duration,
) -> SyncService {
    let credentials = MemoryCredentialStore::default();
    for id in with_password {
        let password: SecretString = PASSWORD.to_owned().into();
        credentials.save(*id, &password).unwrap();
    }
    SyncService::new(krossbooking, Arc::new(credentials), cloud, gap)
}

// ------------------------------------------------------------------ rules

#[tokio::test]
async fn an_expired_session_logs_in_once_more_then_works() {
    let kb = FakeKrossbookingClient::with(
        vec![],
        vec![Err(KbError::TokenExpired), Ok(vec![place("1", "A", 1, 0)])],
    );
    let main = account("Main");
    let cloud = Arc::new(FakeCloud {
        accounts: vec![main.clone()],
        ..Default::default()
    });
    let sync = service(kb.clone(), cloud, &[main.id], Duration::ZERO);
    let result = sync.sync_account(&admin(), main.id).await.unwrap();
    assert!(result.ok);
    assert_eq!(*kb.login_count.lock().unwrap(), 2);
}

#[tokio::test]
async fn an_always_expired_session_stops_after_the_second_login() {
    let kb = FakeKrossbookingClient::with(
        vec![],
        vec![Err(KbError::TokenExpired), Err(KbError::TokenExpired)],
    );
    let main = account("Main");
    let cloud = Arc::new(FakeCloud {
        accounts: vec![main.clone()],
        ..Default::default()
    });
    let sync = service(kb.clone(), cloud.clone(), &[main.id], Duration::ZERO);
    let result = sync.sync_account(&admin(), main.id).await.unwrap();
    assert_eq!(
        result.error,
        Some("Krossbooking ended the session.".to_owned())
    );
    assert_eq!(*kb.login_count.lock().unwrap(), 2);
    assert!(cloud.saved.lock().unwrap().is_empty());
}

#[tokio::test]
async fn one_login_failing_does_not_stop_the_others() {
    let kb = FakeKrossbookingClient::with(
        vec![Err(KbError::WrongLogin), Ok(())],
        vec![Ok(vec![place("1", "A", 1, 0)])],
    );
    let (first, second) = (account("First"), account("Second"));
    let cloud = Arc::new(FakeCloud {
        accounts: vec![first.clone(), second.clone()],
        ..Default::default()
    });
    let sync = service(kb, cloud.clone(), &[first.id, second.id], Duration::ZERO);
    let results = sync.sync_all(&admin()).await.unwrap();
    assert_eq!(
        results.iter().map(|r| r.ok).collect::<Vec<_>>(),
        [false, true]
    );
    assert_eq!(cloud.errors.lock().unwrap()[0].0, first.id);
    assert_eq!(cloud.saved.lock().unwrap()[0].0, second.id);
}

#[tokio::test]
async fn no_saved_password_is_reported_without_calling_krossbooking() {
    let kb = FakeKrossbookingClient::with(vec![], vec![]);
    let main = account("Main");
    let cloud = Arc::new(FakeCloud {
        accounts: vec![main.clone()],
        ..Default::default()
    });
    let sync = service(kb.clone(), cloud, &[], Duration::ZERO);
    let result = sync.sync_account(&admin(), main.id).await.unwrap();
    assert!(result.error.unwrap().starts_with("No password is saved"));
    assert_eq!(*kb.login_count.lock().unwrap(), 0);
}

#[tokio::test]
async fn a_save_that_fails_is_reported() {
    let kb = FakeKrossbookingClient::with(vec![], vec![Ok(vec![place("1", "A", 1, 0)])]);
    let main = account("Main");
    let cloud = Arc::new(FakeCloud {
        accounts: vec![main.clone()],
        refuse_save: true,
        ..Default::default()
    });
    let sync = service(kb, cloud.clone(), &[main.id], Duration::ZERO);
    let result = sync.sync_account(&admin(), main.id).await.unwrap();
    assert!(!result.ok);
    assert_eq!(cloud.errors.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn at_most_one_sync_per_minute_and_login() {
    let list = || Ok(vec![place("1", "A", 1, 0)]);
    let kb = FakeKrossbookingClient::with(vec![], vec![list(), list()]);
    let (first, second) = (account("First"), account("Second"));
    let cloud = Arc::new(FakeCloud {
        accounts: vec![first.clone(), second.clone()],
        ..Default::default()
    });
    let sync = service(
        kb.clone(),
        cloud.clone(),
        &[first.id, second.id],
        Duration::from_secs(60),
    );
    assert!(sync.sync_account(&admin(), first.id).await.unwrap().ok);
    let again = sync.sync_account(&admin(), first.id).await.unwrap();
    assert!(again.error.unwrap().contains("less than a minute ago"));
    assert!(sync.sync_account(&admin(), second.id).await.unwrap().ok);
    assert_eq!(*kb.login_count.lock().unwrap(), 2);
    // Waiting is not a failed sync: nothing is logged.
    assert!(cloud.errors.lock().unwrap().is_empty());
}

#[test]
fn a_result_has_only_what_the_screen_needs() {
    let result = AccountResult {
        account_id: Uuid::nil(),
        label: "Main".into(),
        ok: true,
        counts: SyncCounts {
            found: 12,
            new: 2,
            removed: 1,
        },
        error: None,
    };
    assert_eq!(
        serde_json::to_value(result).unwrap(),
        json!({
            "account_id": "00000000-0000-0000-0000-000000000000", "label": "Main", "ok": true,
            "found": 12, "new": 2, "removed": 1, "error": null
        })
    );
}

// ------------------------------------------------------------------ with Postgres

/// Calls the SQL functions the way PostgREST does: role `authenticated` plus the claims
/// of an admin who signed in with Google.
struct PgCloud {
    db: tokio_postgres::Client,
}

impl PgCloud {
    /// A new database with the Supabase stubs and `schema.sql`.
    async fn start() -> Self {
        let url = std::env::var("ARKATASKS_TEST_DATABASE_URL")
            .expect("set ARKATASKS_TEST_DATABASE_URL to a local Postgres 16");
        let connect = |name: String| {
            let mut config: tokio_postgres::Config = url.parse().unwrap();
            async move {
                if !name.is_empty() {
                    config.dbname(&name);
                }
                let (client, connection) = config.connect(NoTls).await.unwrap();
                tokio::spawn(connection);
                client
            }
        };
        let name = format!("arkatasks_test_{}", Uuid::new_v4().simple());
        let server = connect(String::new()).await;
        server
            .batch_execute(&format!("CREATE DATABASE {name}"))
            .await
            .unwrap();
        let db = connect(name).await;
        // Roles belong to the whole server, so parallel tests must not create them twice.
        db.batch_execute("SELECT pg_advisory_lock(7)")
            .await
            .unwrap();
        for sql in [
            include_str!("../../../../supabase/tests/stubs.sql"),
            include_str!("../../../../supabase/schema.sql"),
            r#"INSERT INTO public.access_allowlist (email, role) VALUES ('owner@example.com', 'admin');
               SELECT pg_advisory_unlock(7);
               SET ROLE authenticated;
               SELECT set_config('request.jwt.claims',
                 '{"email":"owner@example.com","app_metadata":{"provider":"google"}}', false);"#,
        ] {
            db.batch_execute(sql).await.unwrap();
        }
        Self { db }
    }

    async fn add_account(&self) -> Uuid {
        let sql = "SELECT public.kb_add_account('Main', 'demo-hotel', 'sub1')";
        self.db.query_one(sql, &[]).await.unwrap().get(0)
    }

    /// `name|single|double|removed` of every pulled place.
    async fn places(&self) -> Vec<String> {
        let sql = "SELECT concat_ws('|', name, single_beds, double_beds, removed) \
                   FROM public.kb_properties ORDER BY external_id";
        let rows = self.db.query(sql, &[]).await.unwrap();
        rows.iter().map(|row| row.get(0)).collect()
    }

    /// `(ok, places_found, error)` of the newest log row, and how many rows there are.
    async fn last_log(&self) -> (bool, Option<i32>, Option<String>, i64) {
        let sql = "SELECT ok, places_found, error, count(*) OVER () \
                   FROM public.sync_log ORDER BY id DESC LIMIT 1";
        let row = self.db.query_one(sql, &[]).await.unwrap();
        (row.get(0), row.get(1), row.get(2), row.get(3))
    }
}

fn pg_error(error: tokio_postgres::Error) -> CloudError {
    let error = error.as_db_error().expect("a database error");
    explain_code(error.code().code(), error.message()).unwrap()
}

#[async_trait]
impl CloudApi for PgCloud {
    async fn enabled_accounts(&self, _: &AccessToken) -> Result<Vec<Account>, CloudError> {
        let sql = "SELECT id, label, hotel_id, username FROM public.kb_accounts WHERE enabled";
        let rows = self.db.query(sql, &[]).await.map_err(pg_error)?;
        Ok(rows
            .iter()
            .map(|row| Account {
                id: row.get(0),
                label: row.get(1),
                hotel_id: row.get(2),
                username: row.get(3),
            })
            .collect())
    }
    async fn account(&self, token: &AccessToken, id: Uuid) -> Result<Account, CloudError> {
        let accounts = self.enabled_accounts(token).await?;
        Ok(accounts.into_iter().find(|a| a.id == id).unwrap())
    }
    async fn apply_sync(
        &self,
        _: &AccessToken,
        account: Uuid,
        rows: &[PlaceRow],
        started: &Started,
    ) -> Result<SyncCounts, CloudError> {
        let rows = serde_json::to_value(rows).unwrap();
        let sql = "SELECT public.kb_apply_sync($1, $2, $3, $4::text::timestamptz)";
        let row = self
            .db
            .query_one(sql, &[&account, &rows, &APP_VERSION, &started.as_str()])
            .await
            .map_err(pg_error)?;
        Ok(serde_json::from_value(row.get(0)).unwrap())
    }
    async fn report_error(
        &self,
        _: &AccessToken,
        account: Uuid,
        message: &str,
        started: &Started,
    ) -> Result<(), CloudError> {
        let sql = "SELECT public.kb_report_error($1, $2, $3, $4::text::timestamptz)";
        self.db
            .execute(sql, &[&account, &message, &APP_VERSION, &started.as_str()])
            .await
            .map_err(pg_error)?;
        Ok(())
    }
    async fn heartbeat(&self, _: &AccessToken, device: &str) -> Result<(), CloudError> {
        let sql = "SELECT public.app_heartbeat_ping($1, $2)";
        self.db
            .execute(sql, &[&device, &APP_VERSION])
            .await
            .map_err(pg_error)?;
        Ok(())
    }
}

/// A fake Krossbooking server: one valid login, and a list of places.
async fn krossbooking_server(places: serde_json::Value) -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v6/auth/login"))
        .and(wiremock::matchers::body_partial_json(
            json!({ "password": PASSWORD }),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "token": "session-9d" })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v6/auth/login"))
        .respond_with(
            ResponseTemplate::new(404).set_body_json(
                json!({ "error_code": 5, "error_message": "Authentication failed" }),
            ),
        )
        .mount(&server)
        .await;
    Mock::given(path("/api/v6/places"))
        .and(header("authorization", "Bearer session-9d"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "places": places })))
        .mount(&server)
        .await;
    server
}

fn http_client(server: &str) -> Arc<HttpKrossbookingClient> {
    let retry = RetryPolicy {
        retries: 1,
        first_wait: Duration::from_millis(5),
        longest_wait: Duration::from_millis(5),
        timeout: Duration::from_millis(500),
    };
    let url = Url::parse(server).unwrap();
    let places = Box::new(FakeServerPlaces);
    Arc::new(HttpKrossbookingClient::for_test_server(url, retry, Some(places)).unwrap())
}

fn kb_place(id: &str, name: &str, double: u32) -> serde_json::Value {
    json!({ "id": id, "name": name, "size": "Bilocale", "beds": [{ "kind": "double", "count": double }] })
}

#[tokio::test]
#[ignore = "needs ARKATASKS_TEST_DATABASE_URL"]
async fn saves_places_and_running_twice_makes_no_copies() {
    let server = krossbooking_server(json!([
        kb_place("1", "Aurora", 2),
        kb_place("2", "Belvedere", 1)
    ]))
    .await;
    let cloud = Arc::new(PgCloud::start().await);
    let id = cloud.add_account().await;
    let sync = service(
        http_client(&server.uri()),
        cloud.clone(),
        &[id],
        Duration::ZERO,
    );

    let first = sync.sync_all(&admin()).await.unwrap().remove(0);
    assert_eq!(
        (first.ok, first.counts.found, first.counts.new),
        (true, 2, 2)
    );
    let second = sync.sync_all(&admin()).await.unwrap().remove(0);
    assert_eq!((second.counts.found, second.counts.new), (2, 0));
    assert_eq!(cloud.places().await, ["Aurora|0|2|f", "Belvedere|0|1|f"]);
    assert_eq!(cloud.last_log().await, (true, Some(2), None, 2));
}

#[tokio::test]
#[ignore = "needs ARKATASKS_TEST_DATABASE_URL"]
async fn every_kind_of_failure_changes_nothing_and_is_logged() {
    let good = krossbooking_server(json!([kb_place("1", "Aurora", 2)])).await;
    let cloud = Arc::new(PgCloud::start().await);
    let id = cloud.add_account().await;
    let sync = service(
        http_client(&good.uri()),
        cloud.clone(),
        &[id],
        Duration::ZERO,
    );
    assert!(sync.sync_account(&admin(), id).await.unwrap().ok);
    let before = cloud.places().await;

    let slow = MockServer::start().await;
    Mock::given(path("/api/v6/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_delay(Duration::from_secs(3)))
        .mount(&slow)
        .await;
    let broken = MockServer::start().await;
    Mock::given(path("/api/v6/auth/login"))
        .respond_with(ResponseTemplate::new(502))
        .mount(&broken)
        .await;
    let empty = krossbooking_server(json!([])).await;
    let nameless =
        krossbooking_server(json!([kb_place("1", "New name", 5), kb_place("2", " ", 1)])).await;
    let dead = "http://127.0.0.1:9"; // nothing listens there

    let cases = [
        (slow.uri(), "did not answer in time"),
        (broken.uri(), "HTTP 502"),
        (empty.uri(), "returned no places"),
        (nameless.uri(), "a place has no name"),
        (dead.to_owned(), "Could not reach Krossbooking"),
    ];
    for (n, (server, words)) in cases.into_iter().enumerate() {
        let sync = service(http_client(&server), cloud.clone(), &[id], Duration::ZERO);
        let result = sync.sync_account(&admin(), id).await.unwrap();
        let error = result.error.expect("this sync must fail");
        assert!(error.contains(words), "{words}: {error}");
        assert_eq!(cloud.places().await, before, "{words}");
        let logged = (false, None, Some(error), n as i64 + 2);
        assert_eq!(cloud.last_log().await, logged, "{words}");
    }
}

#[tokio::test]
#[ignore = "needs ARKATASKS_TEST_DATABASE_URL"]
async fn a_save_that_breaks_half_way_rolls_back_completely() {
    let cloud = PgCloud::start().await;
    let id = cloud.add_account().await;
    let row = |id: &str, name: &str| PlaceRow {
        external_id: id.into(),
        name: name.into(),
        single_beds: 1,
        double_beds: 1,
        size_hint: None,
        raw: json!({}),
    };
    let started = Started::now();
    cloud
        .apply_sync(&admin(), id, &[row("1", "Aurora")], &started)
        .await
        .unwrap();
    // The first two rows are fine; the empty name breaks the insert after them.
    let rows = [row("1", "Renamed"), row("2", "New"), row("3", "")];
    let error = cloud
        .apply_sync(&admin(), id, &rows, &started)
        .await
        .unwrap_err();
    assert_eq!(error, CloudError::NotSaved);
    assert_eq!(cloud.places().await, ["Aurora|1|1|f"]);
    assert_eq!(cloud.last_log().await.3, 1);
}

#[tokio::test]
#[ignore = "needs ARKATASKS_TEST_DATABASE_URL"]
async fn a_wrong_password_shows_a_plain_error() {
    let server = krossbooking_server(json!([])).await;
    let cloud = Arc::new(PgCloud::start().await);
    let id = cloud.add_account().await;
    let credentials = MemoryCredentialStore::default();
    credentials
        .save(id, &"wrong-one".to_owned().into())
        .unwrap();
    let sync = SyncService::new(
        http_client(&server.uri()),
        Arc::new(credentials),
        cloud.clone(),
        Duration::ZERO,
    );
    let result = sync.sync_account(&admin(), id).await.unwrap();
    assert_eq!(
        result.error.as_deref(),
        Some("Krossbooking refused the hotel ID, username or password.")
    );
}

// ------------------------------------------------------------------ secrets

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Logs everything, at the most talkative level, through a good and several bad syncs.
#[tokio::test(flavor = "current_thread")]
async fn passwords_and_tokens_are_never_in_logs_or_results() {
    let captured = Captured::default();
    let writer = captured.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_span_events(tracing_subscriber::fmt::format::FmtSpan::FULL)
        .with_writer(move || writer.clone())
        .finish();
    // With a single subscriber, `tracing` asks only the current thread whether a log line is
    // wanted, so a test on another thread could switch it off here. Two avoid that shortcut.
    let _second = tracing::Dispatch::new(tracing_subscriber::registry());
    let _guard = tracing::subscriber::set_default(subscriber);

    let good = krossbooking_server(json!([kb_place("1", "Aurora", 2)])).await;
    let broken = MockServer::start().await;
    Mock::given(path("/api/v6/auth/login"))
        .respond_with(ResponseTemplate::new(500).set_body_string(PASSWORD))
        .mount(&broken)
        .await;
    let mut shown = String::new();
    for server in [good.uri(), broken.uri(), "http://127.0.0.1:9".to_owned()] {
        let main = account("Main");
        let cloud = Arc::new(FakeCloud {
            accounts: vec![main.clone()],
            ..Default::default()
        });
        let sync = service(
            http_client(&server),
            cloud.clone(),
            &[main.id],
            Duration::ZERO,
        );
        let results = sync.sync_all(&admin()).await.unwrap();
        shown += &serde_json::to_string(&results).unwrap();
        shown += &format!("{:?}", cloud.errors.lock().unwrap());
        shown += &format!("{:?}", cloud.saved.lock().unwrap());
    }
    let logs = String::from_utf8(captured.0.lock().unwrap().clone()).unwrap();
    assert!(logs.contains("sync saved") && logs.contains("sync failed"));
    for secret in [PASSWORD, "session-9d", "admin-jwt-5c21"] {
        assert!(!logs.contains(secret), "{secret} is in the logs");
        assert!(!shown.contains(secret), "{secret} is in a result");
    }
}
