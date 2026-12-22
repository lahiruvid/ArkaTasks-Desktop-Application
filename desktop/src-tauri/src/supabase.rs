//! Calls the `kb_*` functions of `supabase/schema.sql` with the signed-in admin's own
//! token. No service role key: Supabase checks the admin itself.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{Client, Method, RequestBuilder, StatusCode};
use secrecy::{ExposeSecret, SecretString};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::json;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::config::{web_url, ConnectionStore};
use crate::krossbooking::USER_AGENT;
use crate::mapping::PlaceRow;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// The admin's Supabase access token. React hands it over with each command; it is never
/// stored here.
#[derive(Clone)]
pub struct AccessToken(SecretString);

impl AccessToken {
    pub fn new(token: String) -> Self {
        Self(token.into())
    }
    pub fn expose(&self) -> &str {
        self.0.expose_secret()
    }
}

/// When a sync began, for `sync_log.started_at`.
#[derive(Debug, Clone, Serialize)]
#[serde(transparent)]
pub struct Started(String);

impl Started {
    pub fn now() -> Self {
        let now = OffsetDateTime::now_utc();
        Self(now.format(&Rfc3339).unwrap_or_default())
    }
    #[cfg(test)]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// One row of `public.kb_accounts`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Account {
    pub id: Uuid,
    pub label: String,
    pub hotel_id: String,
    pub username: String,
}

/// What `kb_apply_sync` changed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncCounts {
    pub found: u32,
    pub new: u32,
    pub removed: u32,
}

/// Shown to the owner as it is. No tokens, addresses or reply texts.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CloudError {
    #[error("This app is not connected to Supabase yet.")]
    NotConnected,
    #[error("Could not reach Supabase. Check your internet connection.")]
    Unreachable,
    #[error("Supabase refused this account. Sign out and sign in again as an admin.")]
    Refused,
    #[error(
        "The database is not ready for Krossbooking yet. Run the newest schema.sql in Supabase once."
    )]
    OldSchema,
    /// A message written in `schema.sql` for the owner.
    #[error("{0}.")]
    Rule(String),
    #[error("Supabase could not save the places, so nothing was changed.")]
    NotSaved,
}

#[async_trait]
pub trait CloudApi: Send + Sync {
    /// Logins that are switched on, by label.
    async fn enabled_accounts(&self, token: &AccessToken) -> Result<Vec<Account>, CloudError>;
    async fn account(&self, token: &AccessToken, id: Uuid) -> Result<Account, CloudError>;
    /// Saves one complete pull. Everything or nothing.
    async fn apply_sync(
        &self,
        token: &AccessToken,
        account: Uuid,
        rows: &[PlaceRow],
        started: &Started,
    ) -> Result<SyncCounts, CloudError>;
    async fn report_error(
        &self,
        token: &AccessToken,
        account: Uuid,
        message: &str,
        started: &Started,
    ) -> Result<(), CloudError>;
    async fn heartbeat(&self, token: &AccessToken, device: &str) -> Result<(), CloudError>;
}

pub struct HttpSupabase {
    http: Client,
    connection: Arc<ConnectionStore>,
}

impl HttpSupabase {
    pub fn new(connection: Arc<ConnectionStore>) -> Result<Self, String> {
        let http = Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Could not start the network client.".to_owned())?;
        Ok(Self { http, connection })
    }

    fn request(
        &self,
        method: Method,
        path: &str,
        token: &AccessToken,
    ) -> Result<RequestBuilder, CloudError> {
        let connection = self.connection.get();
        let (Some(base), Some(key)) = (connection.supabase_url, connection.supabase_key) else {
            return Err(CloudError::NotConnected);
        };
        let url = web_url(&base)
            .ok()
            .and_then(|url| url.join(&format!("/rest/v1/{path}")).ok())
            .ok_or(CloudError::NotConnected)?;
        Ok(self
            .http
            .request(method, url)
            .header("apikey", key)
            .bearer_auth(token.expose()))
    }

    async fn call<T: DeserializeOwned>(
        &self,
        name: &'static str,
        token: &AccessToken,
        args: serde_json::Value,
    ) -> Result<T, CloudError> {
        let request = self
            .request(Method::POST, &format!("rpc/{name}"), token)?
            .json(&args);
        send(request).await
    }

    async fn accounts(
        &self,
        token: &AccessToken,
        filter: &str,
    ) -> Result<Vec<Account>, CloudError> {
        let path = format!("kb_accounts?select=id,label,hotel_id,username&{filter}&order=label");
        send(self.request(Method::GET, &path, token)?).await
    }
}

#[async_trait]
impl CloudApi for HttpSupabase {
    async fn enabled_accounts(&self, token: &AccessToken) -> Result<Vec<Account>, CloudError> {
        self.accounts(token, "enabled=is.true").await
    }

    async fn account(&self, token: &AccessToken, id: Uuid) -> Result<Account, CloudError> {
        self.accounts(token, &format!("id=eq.{id}"))
            .await?
            .pop()
            .ok_or_else(|| CloudError::Rule("This Krossbooking login no longer exists".into()))
    }

    #[tracing::instrument(name = "supabase.apply_sync", skip_all, fields(places = rows.len()))]
    async fn apply_sync(
        &self,
        token: &AccessToken,
        account: Uuid,
        rows: &[PlaceRow],
        started: &Started,
    ) -> Result<SyncCounts, CloudError> {
        let args = json!({
            "p_account": account,
            "p_rows": rows,
            "p_app_version": APP_VERSION,
            "p_started_at": started,
        });
        self.call("kb_apply_sync", token, args).await
    }

    async fn report_error(
        &self,
        token: &AccessToken,
        account: Uuid,
        message: &str,
        started: &Started,
    ) -> Result<(), CloudError> {
        let args = json!({
            "p_account": account,
            "p_error": message,
            "p_app_version": APP_VERSION,
            "p_started_at": started,
        });
        self.call("kb_report_error", token, args).await
    }

    async fn heartbeat(&self, token: &AccessToken, device: &str) -> Result<(), CloudError> {
        let args = json!({ "p_device": device, "p_version": APP_VERSION });
        self.call("app_heartbeat_ping", token, args).await
    }
}

async fn send<T: DeserializeOwned>(request: RequestBuilder) -> Result<T, CloudError> {
    let response = request.send().await.map_err(|_| CloudError::Unreachable)?;
    let status = response.status();
    let body = response.text().await.map_err(|_| CloudError::Unreachable)?;
    if !status.is_success() {
        return Err(explain(status, &body));
    }
    // Functions that return nothing answer 204 with an empty body.
    let body = if body.trim().is_empty() {
        "null"
    } else {
        &body
    };
    serde_json::from_str(body).map_err(|_| CloudError::NotSaved)
}

fn explain(status: StatusCode, body: &str) -> CloudError {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct PostgrestError {
        code: String,
        message: String,
    }
    let error: PostgrestError = serde_json::from_str(body).unwrap_or_default();
    explain_code(&error.code, &error.message).unwrap_or(match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => CloudError::Refused,
        status if status.is_server_error() => CloudError::Unreachable,
        _ => CloudError::NotSaved,
    })
}

/// PostgREST and Postgres error codes that have a clear meaning here.
pub fn explain_code(code: &str, message: &str) -> Option<CloudError> {
    match code {
        "42501" | "PGRST301" | "PGRST302" | "PGRST303" => Some(CloudError::Refused),
        "PGRST202" | "PGRST205" | "42P01" | "42883" => Some(CloudError::OldSchema),
        // Raised on purpose in schema.sql, in words for the owner.
        "22023" | "P0002" => Some(CloudError::Rule(message.trim_end_matches('.').to_owned())),
        "" => None,
        _ => Some(CloudError::NotSaved),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Connection;
    use wiremock::matchers::{body_json, header, method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn cloud(server: &MockServer) -> HttpSupabase {
        let dir = std::env::temp_dir().join(format!("arkatasks-test-{}", Uuid::new_v4()));
        let store = ConnectionStore::open(&dir);
        store
            .save(Connection {
                supabase_url: Some(server.uri()),
                supabase_key: Some("sb_publishable_example".into()),
                ..Default::default()
            })
            .unwrap();
        HttpSupabase::new(Arc::new(store)).unwrap()
    }

    fn token() -> AccessToken {
        AccessToken::new("admin-jwt".into())
    }

    #[tokio::test]
    async fn sends_the_admins_own_token_and_reads_the_counts() {
        let server = MockServer::start().await;
        let account = Uuid::new_v4();
        let started = Started::now();
        Mock::given(method("POST"))
            .and(path("/rest/v1/rpc/kb_apply_sync"))
            .and(header("authorization", "Bearer admin-jwt"))
            .and(header("apikey", "sb_publishable_example"))
            .and(body_json(json!({
                "p_account": account, "p_rows": [], "p_app_version": APP_VERSION,
                "p_started_at": started
            })))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_json(json!({ "found": 3, "new": 2, "removed": 1 })),
            )
            .mount(&server)
            .await;
        let counts = cloud(&server)
            .apply_sync(&token(), account, &[], &started)
            .await
            .unwrap();
        assert_eq!(
            counts,
            SyncCounts {
                found: 3,
                new: 2,
                removed: 1
            }
        );
    }

    #[tokio::test]
    async fn asks_only_for_logins_that_are_switched_on() {
        let server = MockServer::start().await;
        let id = Uuid::new_v4();
        Mock::given(method("GET"))
            .and(path("/rest/v1/kb_accounts"))
            .and(query_param("enabled", "is.true"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!([
                { "id": id, "label": "Main", "hotel_id": "demo-hotel", "username": "sub1" }
            ])))
            .mount(&server)
            .await;
        let accounts = cloud(&server).enabled_accounts(&token()).await.unwrap();
        assert_eq!(accounts[0].id, id);
    }

    #[tokio::test]
    async fn a_heartbeat_has_no_answer_body() {
        let server = MockServer::start().await;
        Mock::given(path("/rest/v1/rpc/app_heartbeat_ping"))
            .respond_with(ResponseTemplate::new(204))
            .mount(&server)
            .await;
        cloud(&server)
            .heartbeat(&token(), "device-0001")
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn errors_become_plain_words() {
        for (status, code, message, expected) in [
            (
                403,
                "42501",
                "Only an admin can do this",
                CloudError::Refused,
            ),
            (401, "PGRST303", "JWT expired", CloudError::Refused),
            (404, "PGRST202", "no function", CloudError::OldSchema),
            (404, "PGRST205", "no table", CloudError::OldSchema),
            (
                400,
                "22023",
                "Krossbooking returned no places, so nothing was changed",
                CloudError::Rule("Krossbooking returned no places, so nothing was changed".into()),
            ),
            (400, "23502", "null value in column", CloudError::NotSaved),
            (502, "", "", CloudError::Unreachable),
        ] {
            let server = MockServer::start().await;
            Mock::given(path("/rest/v1/rpc/kb_apply_sync"))
                .respond_with(
                    ResponseTemplate::new(status)
                        .set_body_json(json!({ "code": code, "message": message })),
                )
                .mount(&server)
                .await;
            let error = cloud(&server)
                .apply_sync(&token(), Uuid::new_v4(), &[], &Started::now())
                .await
                .unwrap_err();
            assert_eq!(error, expected, "{status} {code}");
        }
    }

    #[tokio::test]
    async fn says_when_the_app_is_not_connected() {
        let dir = std::env::temp_dir().join(format!("arkatasks-test-{}", Uuid::new_v4()));
        let cloud = HttpSupabase::new(Arc::new(ConnectionStore::open(&dir))).unwrap();
        let error = cloud.enabled_accounts(&token()).await.unwrap_err();
        assert_eq!(error, CloudError::NotConnected);
    }
}
