//! The desktop app's sign of life in Supabase, sent with the signed-in admin's own token.
//! No service role key: Supabase checks the admin itself.

use std::sync::Arc;
use std::time::Duration;

use reqwest::{Client, StatusCode};
use secrecy::{ExposeSecret, SecretString};
use serde_json::json;

use crate::config::{web_url, ConnectionStore};

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const USER_AGENT: &str = concat!("ArkaTasks-Desktop/", env!("CARGO_PKG_VERSION"));

/// The admin's Supabase access token. React hands it over with the command; it is never
/// stored here.
pub struct AccessToken(SecretString);

impl AccessToken {
    pub fn new(token: String) -> Self {
        Self(token.into())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CloudError {
    #[error("This app is not connected to Supabase yet.")]
    NotConnected,
    #[error("Could not reach Supabase. Check your internet connection.")]
    Unreachable,
    #[error("Supabase refused this account. Sign out and sign in again as an admin.")]
    Refused,
    #[error(
        "Supabase could not save the sign of life (HTTP {0}). Run the newest schema.sql once."
    )]
    NotSaved(u16),
}

pub struct Supabase {
    http: Client,
    connection: Arc<ConnectionStore>,
    device_id: String,
}

impl Supabase {
    pub fn new(connection: Arc<ConnectionStore>, device_id: String) -> Result<Self, String> {
        let http = Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "Could not start the network client.".to_owned())?;
        Ok(Self {
            http,
            connection,
            device_id,
        })
    }

    pub async fn heartbeat(&self, token: &AccessToken) -> Result<(), CloudError> {
        let connection = self.connection.get();
        let (Some(base), Some(key)) = (connection.supabase_url, connection.supabase_key) else {
            return Err(CloudError::NotConnected);
        };
        let url = web_url(&base)
            .ok()
            .and_then(|url| url.join("/rest/v1/rpc/app_heartbeat_ping").ok())
            .ok_or(CloudError::NotConnected)?;
        let reply = self
            .http
            .post(url)
            .header("apikey", key)
            .bearer_auth(token.0.expose_secret())
            .json(&json!({ "p_device": self.device_id, "p_version": APP_VERSION }))
            .send()
            .await
            .map_err(|_| CloudError::Unreachable)?;
        match reply.status() {
            status if status.is_success() => Ok(()),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(CloudError::Refused),
            status if status.is_server_error() => Err(CloudError::Unreachable),
            status => Err(CloudError::NotSaved(status.as_u16())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Connection;
    use wiremock::matchers::{body_json, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn supabase(connection: Connection) -> Supabase {
        let dir = std::env::temp_dir().join(format!("arkatasks-test-{}", uuid::Uuid::new_v4()));
        let store = ConnectionStore::open(&dir);
        store.save(connection).unwrap();
        Supabase::new(Arc::new(store), "device-0001".into()).unwrap()
    }

    fn connected(server: &MockServer) -> Supabase {
        supabase(Connection {
            supabase_url: Some(server.uri()),
            supabase_key: Some("sb_publishable_example".into()),
            ..Default::default()
        })
    }

    fn token() -> AccessToken {
        AccessToken::new("admin-jwt".into())
    }

    #[tokio::test]
    async fn sends_the_admins_own_token() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/rest/v1/rpc/app_heartbeat_ping"))
            .and(header("authorization", "Bearer admin-jwt"))
            .and(header("apikey", "sb_publishable_example"))
            .and(body_json(
                json!({ "p_device": "device-0001", "p_version": APP_VERSION }),
            ))
            .respond_with(ResponseTemplate::new(204))
            .mount(&server)
            .await;
        connected(&server).heartbeat(&token()).await.unwrap();
    }

    #[tokio::test]
    async fn errors_become_plain_words() {
        for (status, expected) in [
            (401, CloudError::Refused),
            (403, CloudError::Refused),
            (404, CloudError::NotSaved(404)),
            (502, CloudError::Unreachable),
        ] {
            let server = MockServer::start().await;
            Mock::given(method("POST"))
                .respond_with(ResponseTemplate::new(status))
                .mount(&server)
                .await;
            let error = connected(&server).heartbeat(&token()).await.unwrap_err();
            assert_eq!(error, expected);
        }
    }

    #[tokio::test]
    async fn says_when_the_app_is_not_connected() {
        let error = supabase(Connection::default())
            .heartbeat(&token())
            .await
            .unwrap_err();
        assert_eq!(error, CloudError::NotConnected);
    }
}
