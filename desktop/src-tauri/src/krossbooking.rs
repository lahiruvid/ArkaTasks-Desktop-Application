//! The only module that talks to Krossbooking.
//!
//! Confirmed (2026-12-22, from the login page and a refused login):
//! - `POST https://<hotel_id>.krossbooking.com/api/v6/auth/login` with the JSON body
//!   `{"hotel_id", "username", "password"}`.
//! - A wrong login answers with `error_code` 5, whatever the HTTP status is.
//! - A 401 on any later call means the session is over.
//!
//! Not confirmed: which call lists the places, what it returns, and how calls after the
//! login must be signed. Krossbooking has no public documentation for it. Until the owner
//! has official access or a confirmed request, [`HttpKrossbookingClient::new`] has no
//! places call and `list_properties` says so. To add it, implement [`PlacesCall`] and pass
//! it in `new`; nothing else has to change.
//!
//! This client says honestly what it is (user agent "ArkaTasks-Desktop"). When
//! Krossbooking's firewall refuses it, it stops and reports that.

use std::fmt;
use std::time::{Duration, SystemTime};

use async_trait::async_trait;
use reqwest::header::{HeaderMap, RETRY_AFTER};
use reqwest::{Client, RequestBuilder, StatusCode};
use secrecy::{ExposeSecret, SecretString};
use serde_json::json;
use url::Url;

pub const USER_AGENT: &str = concat!("ArkaTasks-Desktop/", env!("CARGO_PKG_VERSION"));

/// A Krossbooking subdomain. It becomes part of the address that receives the password,
/// so nothing but letters, digits and dashes gets through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HotelId(String);

impl HotelId {
    pub fn parse(text: &str) -> Result<Self, KbError> {
        let id = text.trim().to_ascii_lowercase();
        let ok = (1..=63).contains(&id.len())
            && id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !id.starts_with('-')
            && !id.ends_with('-');
        if ok {
            Ok(Self(id))
        } else {
            Err(KbError::BadHotelId)
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

pub struct Login {
    pub hotel: HotelId,
    pub username: String,
    pub password: SecretString,
}

/// Proof of a login. Opaque and never printed. Only a [`PlacesCall`] reads it.
#[derive(Debug, Clone)]
#[cfg_attr(not(any(test, feature = "e2e")), allow(dead_code))]
pub struct Token(SecretString);

impl Token {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into().into())
    }
    #[cfg_attr(not(any(test, feature = "e2e")), allow(dead_code))]
    pub fn expose(&self) -> &str {
        self.0.expose_secret()
    }
}

/// A place as this app needs it. No guest or booking data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KbProperty {
    pub id: String,
    pub name: String,
    pub beds: Vec<KbBed>,
    pub size: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KbBed {
    pub kind: String,
    pub count: u32,
}

/// Every message is shown to the owner as it is. No passwords, tokens or reply texts.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum KbError {
    #[error("The hotel ID is the first part of your Krossbooking address: letters, digits and dashes only.")]
    BadHotelId,
    #[error("Krossbooking refused the hotel ID, username or password.")]
    WrongLogin,
    #[error("Krossbooking ended the session.")]
    TokenExpired,
    #[error("Krossbooking needs you to sign in on its website first. It may ask for a new password or a code.")]
    NeedsWebsite,
    #[error("Krossbooking's firewall blocked this computer. Try again later, or ask Krossbooking for API access.")]
    Blocked,
    #[error("Krossbooking did not answer in time. Try again later.")]
    Timeout,
    #[error("Could not reach Krossbooking. Check the hotel ID and your internet connection.")]
    Unreachable,
    #[error("Krossbooking has a problem right now (HTTP {0}). Try again later.")]
    Server(u16),
    #[error("Krossbooking answered in a way this app does not know (HTTP {0}).")]
    Unexpected(u16),
    #[error("The list of places from Krossbooking is not valid: {0}.")]
    BadPlaces(&'static str),
    #[error("The login works, but reading places from Krossbooking is not switched on in this version yet.")]
    PlacesNotConfirmed,
}

#[async_trait]
pub trait KrossbookingClient: Send + Sync {
    async fn login(&self, login: &Login) -> Result<Token, KbError>;
    async fn list_properties(
        &self,
        hotel: &HotelId,
        token: &Token,
    ) -> Result<Vec<KbProperty>, KbError>;
}

/// The one request that is still missing: how to ask for the places, and how to read them.
pub trait PlacesCall: Send + Sync {
    fn request(&self, http: &Client, api: &Url, token: &Token) -> Result<RequestBuilder, KbError>;
    fn read(&self, body: &str) -> Result<Vec<KbProperty>, KbError>;
}

#[derive(Debug, Clone, Copy)]
pub struct RetryPolicy {
    /// Extra tries after the first one.
    pub retries: u32,
    pub first_wait: Duration,
    pub longest_wait: Duration,
    pub timeout: Duration,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            retries: 3,
            first_wait: Duration::from_secs(1),
            longest_wait: Duration::from_secs(60),
            timeout: Duration::from_secs(20),
        }
    }
}

pub struct HttpKrossbookingClient {
    http: Client,
    retry: RetryPolicy,
    places: Option<Box<dyn PlacesCall>>,
    /// Test servers only. In a release build the address is always Krossbooking's.
    test_server: Option<Url>,
}

impl HttpKrossbookingClient {
    #[cfg_attr(feature = "e2e", allow(dead_code))]
    pub fn new(places: Option<Box<dyn PlacesCall>>) -> Result<Self, String> {
        Self::build(RetryPolicy::default(), places, None)
    }

    #[cfg(any(test, feature = "e2e"))]
    pub fn for_test_server(
        server: Url,
        retry: RetryPolicy,
        places: Option<Box<dyn PlacesCall>>,
    ) -> Result<Self, String> {
        Self::build(retry, places, Some(server))
    }

    fn build(
        retry: RetryPolicy,
        places: Option<Box<dyn PlacesCall>>,
        test_server: Option<Url>,
    ) -> Result<Self, String> {
        let http = Client::builder()
            .user_agent(USER_AGENT)
            .timeout(retry.timeout)
            // The password only ever goes to the address built below.
            .redirect(reqwest::redirect::Policy::none())
            .https_only(test_server.is_none())
            .build()
            .map_err(|_| "Could not start the network client.".to_owned())?;
        Ok(Self {
            http,
            retry,
            places,
            test_server,
        })
    }

    fn api(&self, hotel: &HotelId) -> Result<Url, KbError> {
        let base = match &self.test_server {
            Some(server) => server.clone(),
            None => Url::parse(&format!("https://{}.krossbooking.com/", hotel.as_str()))
                .map_err(|_| KbError::BadHotelId)?,
        };
        base.join("api/v6/").map_err(|_| KbError::BadHotelId)
    }

    /// Sends a request, and again after growing waits when the problem may pass by itself.
    async fn send(&self, request: RequestBuilder) -> Result<Reply, KbError> {
        let mut wait = self.retry.first_wait;
        let mut tries_left = self.retry.retries;
        loop {
            let attempt = request.try_clone().ok_or(KbError::Unreachable)?;
            let (problem, asked_wait) = match read_reply(attempt).await {
                Ok(reply) => match reply.passing_problem() {
                    None => return Ok(reply),
                    Some(problem) => (problem, reply.retry_after),
                },
                Err(problem) => (problem, None),
            };
            if tries_left == 0 {
                return Err(problem);
            }
            tries_left -= 1;
            let pause = asked_wait.unwrap_or(wait).min(self.retry.longest_wait);
            tracing::info!(problem = %problem, pause_ms = pause.as_millis() as u64, "retrying Krossbooking");
            tokio::time::sleep(pause).await;
            wait = wait.saturating_mul(2);
        }
    }
}

#[async_trait]
impl KrossbookingClient for HttpKrossbookingClient {
    #[tracing::instrument(name = "krossbooking.login", skip_all)]
    async fn login(&self, login: &Login) -> Result<Token, KbError> {
        let url = self
            .api(&login.hotel)?
            .join("auth/login")
            .map_err(|_| KbError::BadHotelId)?;
        let request = self.http.post(url).json(&json!({
            "hotel_id": login.hotel.as_str(),
            "username": login.username,
            "password": login.password.expose_secret(),
        }));
        let reply = self.send(request).await?;
        match reply.problem() {
            None => Ok(Token::new(reply.body)),
            // A session cannot end before it starts: this is a refused login.
            Some(KbError::TokenExpired) => Err(KbError::WrongLogin),
            Some(problem) => Err(problem),
        }
    }

    #[tracing::instrument(name = "krossbooking.list_properties", skip_all)]
    async fn list_properties(
        &self,
        hotel: &HotelId,
        token: &Token,
    ) -> Result<Vec<KbProperty>, KbError> {
        let Some(places) = &self.places else {
            return Err(KbError::PlacesNotConfirmed);
        };
        let request = places.request(&self.http, &self.api(hotel)?, token)?;
        let reply = self.send(request).await?;
        match reply.problem() {
            None => places.read(&reply.body),
            Some(problem) => Err(problem),
        }
    }
}

struct Reply {
    status: StatusCode,
    firewall: bool,
    retry_after: Option<Duration>,
    body: String,
}

async fn read_reply(request: RequestBuilder) -> Result<Reply, KbError> {
    let explain = |error: reqwest::Error| {
        if error.is_timeout() {
            KbError::Timeout
        } else {
            KbError::Unreachable
        }
    };
    let response = request.send().await.map_err(explain)?;
    let status = response.status();
    let challenged = response.headers().contains_key("cf-mitigated");
    let retry_after = retry_after(response.headers());
    let body = response.text().await.map_err(explain)?;
    let firewall =
        challenged || (status == StatusCode::FORBIDDEN && body.contains("you have been blocked"));
    Ok(Reply {
        status,
        firewall,
        retry_after,
        body,
    })
}

impl Reply {
    fn error_code(&self) -> Option<i64> {
        let body: serde_json::Value = serde_json::from_str(&self.body).ok()?;
        body.get("error_code")?.as_i64().filter(|code| *code != 0)
    }

    /// Problems worth another try: too many requests, and errors on their side.
    fn passing_problem(&self) -> Option<KbError> {
        let passing = self.status == StatusCode::TOO_MANY_REQUESTS || self.status.is_server_error();
        (passing && !self.firewall && self.error_code() != Some(5))
            .then(|| KbError::Server(self.status.as_u16()))
    }

    fn problem(&self) -> Option<KbError> {
        if self.firewall {
            return Some(KbError::Blocked);
        }
        match (self.error_code(), self.status) {
            (Some(5), _) => Some(KbError::WrongLogin),
            (_, StatusCode::UNAUTHORIZED) => Some(KbError::TokenExpired),
            (Some(28), _) => Some(KbError::NeedsWebsite),
            (None, status) if status.is_success() => None,
            (_, status) => Some(KbError::Unexpected(status.as_u16())),
        }
    }
}

/// `Retry-After` in seconds or as a date.
fn retry_after(headers: &HeaderMap) -> Option<Duration> {
    let value = headers.get(RETRY_AFTER)?.to_str().ok()?.trim();
    if let Ok(seconds) = value.parse() {
        return Some(Duration::from_secs(seconds));
    }
    let when = httpdate::parse_http_date(value).ok()?;
    Some(
        when.duration_since(SystemTime::now())
            .unwrap_or(Duration::ZERO),
    )
}

impl fmt::Display for HotelId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// A made-up places call for the fake Krossbooking server. It says nothing about the real
/// one: `GET places` with the login's token, answered with
/// `{"places": [{"id", "name", "size", "beds": [{"kind", "count"}]}]}`.
#[cfg(any(test, feature = "e2e"))]
pub struct FakeServerPlaces;

#[cfg(any(test, feature = "e2e"))]
impl PlacesCall for FakeServerPlaces {
    fn request(&self, http: &Client, api: &Url, token: &Token) -> Result<RequestBuilder, KbError> {
        let login: serde_json::Value =
            serde_json::from_str(token.expose()).map_err(|_| KbError::TokenExpired)?;
        let token = login["token"].as_str().ok_or(KbError::TokenExpired)?;
        let url = api.join("places").map_err(|_| KbError::BadHotelId)?;
        Ok(http.get(url).bearer_auth(token))
    }

    fn read(&self, body: &str) -> Result<Vec<KbProperty>, KbError> {
        #[derive(serde::Deserialize)]
        struct List {
            places: Vec<Place>,
        }
        #[derive(serde::Deserialize)]
        struct Place {
            id: String,
            name: String,
            size: Option<String>,
            beds: Vec<Bed>,
        }
        #[derive(serde::Deserialize)]
        struct Bed {
            kind: String,
            count: u32,
        }
        let list: List =
            serde_json::from_str(body).map_err(|_| KbError::BadPlaces("it cannot be read"))?;
        Ok(list
            .places
            .into_iter()
            .map(|p| KbProperty {
                id: p.id,
                name: p.name,
                size: p.size,
                beds: p
                    .beds
                    .into_iter()
                    .map(|b| KbBed {
                        kind: b.kind,
                        count: b.count,
                    })
                    .collect(),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::matchers::{body_json, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const LOGIN: &str = "/api/v6/auth/login";

    fn quick() -> RetryPolicy {
        RetryPolicy {
            retries: 3,
            first_wait: Duration::from_millis(5),
            longest_wait: Duration::from_millis(50),
            timeout: Duration::from_millis(400),
        }
    }

    fn client(server: &MockServer) -> HttpKrossbookingClient {
        let url = Url::parse(&server.uri()).unwrap();
        HttpKrossbookingClient::for_test_server(url, quick(), Some(Box::new(FakeServerPlaces)))
            .unwrap()
    }

    fn login() -> Login {
        Login {
            hotel: HotelId::parse("demo-hotel").unwrap(),
            username: "sub1".into(),
            password: "fake-password".to_owned().into(),
        }
    }

    async fn answers(server: &MockServer, reply: ResponseTemplate) {
        Mock::given(method("POST"))
            .and(path(LOGIN))
            .respond_with(reply)
            .mount(server)
            .await;
    }

    #[test]
    fn a_hotel_id_can_only_be_a_subdomain() {
        assert_eq!(
            HotelId::parse(" Demo-Hotel ").unwrap().as_str(),
            "demo-hotel"
        );
        for bad in [
            "",
            "a.b",
            "evil.example.com/",
            "a/b",
            "a@b",
            "-a",
            "a-",
            "a b",
            "é",
        ] {
            assert_eq!(HotelId::parse(bad), Err(KbError::BadHotelId), "{bad}");
        }
    }

    #[test]
    fn a_release_client_only_calls_krossbooking_over_https() {
        let client = HttpKrossbookingClient::new(None).unwrap();
        let api = client.api(&HotelId::parse("demo-hotel").unwrap()).unwrap();
        assert_eq!(api.as_str(), "https://demo-hotel.krossbooking.com/api/v6/");
    }

    #[tokio::test]
    async fn login_sends_the_confirmed_fields() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path(LOGIN))
            .and(header("user-agent", USER_AGENT))
            .and(body_json(json!({
                "hotel_id": "demo-hotel", "username": "sub1", "password": "fake-password"
            })))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "token": "t1" })))
            .expect(1)
            .mount(&server)
            .await;
        let token = client(&server).login(&login()).await.unwrap();
        assert!(!format!("{token:?}").contains("t1"));
    }

    #[tokio::test]
    async fn error_code_5_is_a_wrong_login_whatever_the_status() {
        for status in [404, 200, 401, 500] {
            let server = MockServer::start().await;
            let body = json!({ "error_code": 5, "error_message": "Authentication failed" });
            Mock::given(path(LOGIN))
                .respond_with(ResponseTemplate::new(status).set_body_json(body))
                .expect(1) // never tried again
                .mount(&server)
                .await;
            let error = client(&server).login(&login()).await.unwrap_err();
            assert_eq!(error, KbError::WrongLogin, "HTTP {status}");
        }
    }

    #[tokio::test]
    async fn a_firewall_page_stops_at_once() {
        for reply in [
            ResponseTemplate::new(403).set_body_string("<h1>Sorry, you have been blocked</h1>"),
            ResponseTemplate::new(503).insert_header("cf-mitigated", "challenge"),
        ] {
            let server = MockServer::start().await;
            Mock::given(path(LOGIN))
                .respond_with(reply)
                .expect(1)
                .mount(&server)
                .await;
            let error = client(&server).login(&login()).await.unwrap_err();
            assert_eq!(error, KbError::Blocked);
        }
    }

    #[tokio::test]
    async fn retries_a_passing_problem_then_works() {
        let server = MockServer::start().await;
        Mock::given(path(LOGIN))
            .respond_with(ResponseTemplate::new(503))
            .up_to_n_times(2)
            .mount(&server)
            .await;
        answers(
            &server,
            ResponseTemplate::new(200).set_body_json(json!({ "token": "t" })),
        )
        .await;
        client(&server).login(&login()).await.unwrap();
        assert_eq!(server.received_requests().await.unwrap().len(), 3);
    }

    #[tokio::test]
    async fn gives_up_after_three_retries() {
        let server = MockServer::start().await;
        answers(&server, ResponseTemplate::new(500)).await;
        let error = client(&server).login(&login()).await.unwrap_err();
        assert_eq!(error, KbError::Server(500));
        assert_eq!(server.received_requests().await.unwrap().len(), 4);
    }

    #[tokio::test]
    async fn waits_as_long_as_retry_after_says() {
        let server = MockServer::start().await;
        Mock::given(path(LOGIN))
            .respond_with(ResponseTemplate::new(429).insert_header("Retry-After", "1"))
            .up_to_n_times(1)
            .mount(&server)
            .await;
        answers(
            &server,
            ResponseTemplate::new(200).set_body_json(json!({ "token": "t" })),
        )
        .await;
        let mut client = client(&server);
        client.retry.longest_wait = Duration::from_secs(5);
        let start = std::time::Instant::now();
        client.login(&login()).await.unwrap();
        assert!(start.elapsed() >= Duration::from_secs(1));
    }

    #[tokio::test]
    async fn a_silent_server_is_a_timeout() {
        let server = MockServer::start().await;
        answers(
            &server,
            ResponseTemplate::new(200).set_delay(Duration::from_secs(5)),
        )
        .await;
        let mut client = client(&server);
        client.retry.retries = 1;
        assert_eq!(client.login(&login()).await.unwrap_err(), KbError::Timeout);
    }

    #[tokio::test]
    async fn never_follows_a_redirect_with_the_password() {
        let server = MockServer::start().await;
        let elsewhere = MockServer::start().await;
        let target = format!("{}/steal", elsewhere.uri());
        answers(
            &server,
            ResponseTemplate::new(307).insert_header("Location", target.as_str()),
        )
        .await;
        let error = client(&server).login(&login()).await.unwrap_err();
        assert_eq!(error, KbError::Unexpected(307));
        assert!(elsewhere.received_requests().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn lists_places_and_notices_an_ended_session() {
        let server = MockServer::start().await;
        Mock::given(path("/api/v6/places"))
            .and(header("authorization", "Bearer good"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "places": [
                { "id": "1", "name": "Aurora", "size": null, "beds": [{ "kind": "single", "count": 2 }] }
            ]})))
            .mount(&server)
            .await;
        Mock::given(path("/api/v6/places"))
            .respond_with(ResponseTemplate::new(401))
            .mount(&server)
            .await;
        let client = client(&server);
        let hotel = HotelId::parse("demo-hotel").unwrap();
        let places = client
            .list_properties(&hotel, &Token::new(r#"{"token":"good"}"#))
            .await
            .unwrap();
        assert_eq!(places[0].beds[0].count, 2);
        let error = client
            .list_properties(&hotel, &Token::new(r#"{"token":"old"}"#))
            .await
            .unwrap_err();
        assert_eq!(error, KbError::TokenExpired);
    }

    #[tokio::test]
    async fn a_release_client_says_that_places_are_not_switched_on() {
        let client = HttpKrossbookingClient::new(None).unwrap();
        let hotel = HotelId::parse("demo-hotel").unwrap();
        let error = client
            .list_properties(&hotel, &Token::new("x"))
            .await
            .unwrap_err();
        assert_eq!(error, KbError::PlacesNotConfirmed);
    }
}
