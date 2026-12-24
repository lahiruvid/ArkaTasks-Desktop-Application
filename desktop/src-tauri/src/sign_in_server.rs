//! Google sign-in ends in the browser. The browser brings the answer to this small web server
//! inside the app, and gets a page that says whether the owner is signed in.
//!
//! Only this computer can reach it. It is open for one answer and at most five minutes, and
//! only under an address that nobody can guess: its last part belongs to this sign-in alone,
//! which is what "state" does in other sign-ins. The answer is useless without the PKCE verifier
//! that stays in this app's web view.

use std::net::Ipv4Addr;
use std::ops::RangeInclusive;
use std::sync::Mutex;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinSet;
use tokio::time::timeout;
use url::Url;
use uuid::Uuid;

use crate::auth_link::AuthCallback;

/// Supabase must know them: Authentication, URL Configuration, Redirect URLs.
const PORTS: RangeInclusive<u16> = 4710..=4714;
const PATH: &str = "/auth-callback";
const OPEN_FOR: Duration = Duration::from_secs(5 * 60);
/// The browser tab waits so long until the app has finished the sign-in.
const LONGEST_FINISH: Duration = Duration::from_secs(30);
const LONGEST_REQUEST: Duration = Duration::from_secs(10);
const MOST_BYTES: usize = 8 * 1024;
/// Browsers open some connections that they do not use.
const MOST_CONNECTIONS: usize = 16;

/// The page may load nothing but the logo and the styles that are in it.
const HEADERS: &str = "Content-Type: text/html; charset=utf-8\r\n\
    Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; \
    base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n\
    Referrer-Policy: no-referrer\r\n\
    X-Content-Type-Options: nosniff\r\n\
    Cache-Control: no-store\r\n\
    Connection: close\r\n";
const PAGE: &str = include_str!("sign_in_page.html");
const LOGO: &str = include_str!("../../../frontend/public/favicon.svg");

/// A server that waits for the browser.
pub struct SignInServer {
    listener: TcpListener,
    /// Where the browser must bring the answer.
    pub address: Url,
}

impl SignInServer {
    /// `None`: another program has all the ports.
    pub async fn open() -> Option<Self> {
        Self::open_on(PORTS).await
    }

    async fn open_on(ports: impl IntoIterator<Item = u16>) -> Option<Self> {
        for port in ports {
            let Ok(listener) = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await else {
                continue;
            };
            let port = listener.local_addr().ok()?.port();
            let state = Uuid::new_v4().simple();
            let address = Url::parse(&format!(
                "http://{}:{port}{PATH}/{state}",
                Ipv4Addr::LOCALHOST
            ));
            return address.ok().map(|address| Self { listener, address });
        }
        None
    }

    /// Hands the browser's answer over, waits for the end of the sign-in and shows it in the
    /// browser tab. False: the browser never came.
    pub async fn run(
        self,
        hand_over: impl FnOnce(AuthCallback),
        mut is_signed_in: oneshot::Receiver<bool>,
    ) -> bool {
        let answer = tokio::select! {
            answer = timeout(OPEN_FOR, self.answer()) => answer,
            // The owner has started again, or the browser could not open.
            _ = &mut is_signed_in => return false,
        };
        let Ok((callback, mut browser)) = answer else {
            hand_over(AuthCallback::failed("no answer in five minutes"));
            return false;
        };
        hand_over(callback);
        let is_signed_in = timeout(LONGEST_FINISH, is_signed_in).await == Ok(Ok(true));
        reply(&mut browser, "200 OK", &page(is_signed_in)).await;
        true
    }

    /// The first request that is the answer of this sign-in. After it, the port is closed.
    async fn answer(self) -> (AuthCallback, TcpStream) {
        let mut requests = JoinSet::new();
        loop {
            tokio::select! {
                Some(Ok(Some(answer))) = requests.join_next() => return answer,
                connection = self.listener.accept(), if requests.len() < MOST_CONNECTIONS => {
                    match connection {
                        Ok((browser, _)) => {
                            requests.spawn(read_answer(browser, self.address.clone()));
                        }
                        // The browser went away. Not at once again, in case it is something else.
                        Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                    }
                }
                else => {}
            }
        }
    }
}

/// `None`: another request. The browser also asks for an icon, for example.
async fn read_answer(mut browser: TcpStream, address: Url) -> Option<(AuthCallback, TcpStream)> {
    let request = timeout(LONGEST_REQUEST, read_request(&mut browser))
        .await
        .ok()??;
    match answer_in(&request, &address) {
        Some(answer) => Some((answer, browser)),
        None => {
            reply(&mut browser, "404 Not Found", "").await;
            None
        }
    }
}

/// The first line and the headers. A sign-in answer has nothing after them.
async fn read_request(browser: &mut TcpStream) -> Option<String> {
    let mut text = Vec::new();
    let mut part = [0; 1024];
    while !text.windows(4).any(|end| end == b"\r\n\r\n") {
        let size = browser.read(&mut part).await.ok()?;
        if size == 0 || text.len() + size > MOST_BYTES {
            return None;
        }
        text.extend_from_slice(&part[..size]);
    }
    String::from_utf8(text).ok()
}

/// Only `GET` and only this address. The name of the server counts too: a website can make its
/// own name lead to 127.0.0.1.
fn answer_in(request: &str, address: &Url) -> Option<AuthCallback> {
    let mut lines = request.lines();
    let target = lines.next()?.strip_prefix("GET ")?.split(' ').next()?;
    let host = lines.find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("host").then(|| value.trim())
    })?;
    let url = Url::parse(&format!("http://{host}{target}")).ok()?;
    let is_ours = url.origin() == address.origin() && url.path() == address.path();
    is_ours.then(|| AuthCallback::from_query(&url)).flatten()
}

async fn reply(browser: &mut TcpStream, status: &str, body: &str) {
    let text = format!(
        "HTTP/1.1 {status}\r\n{HEADERS}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    // The owner can have closed the tab. The app goes on without it.
    let _ = browser.write_all(text.as_bytes()).await;
    let _ = browser.shutdown().await;
}

fn page(is_signed_in: bool) -> String {
    let logo = format!("data:image/svg+xml;base64,{}", STANDARD.encode(LOGO));
    let [title, color, icon, headline, text] = if is_signed_in {
        [
            "Signed in",
            "#0b7a71",
            "m8.5 12.2 2.4 2.4 4.8-5",
            "You’re signed in to ArkaTasks.",
            "You can close this tab.",
        ]
    } else {
        [
            "Sign-in didn’t finish",
            "#b91c1c",
            "M12 7.5v5.2M12 16.3h.01",
            "Sign-in didn’t finish.",
            "Try again in the app.",
        ]
    };
    [
        ("{{logo}}", logo.as_str()),
        ("{{title}}", title),
        ("{{color}}", color),
        ("{{icon}}", icon),
        ("{{headline}}", headline),
        ("{{text}}", text),
    ]
    .iter()
    .fold(PAGE.to_owned(), |page, (name, value)| {
        page.replace(name, value)
    })
}

/// The sign-in that waits for its end, if there is one. A new one ends the wait of the old one.
#[derive(Default)]
pub struct WaitingSignIn(Mutex<Option<oneshot::Sender<bool>>>);

impl WaitingSignIn {
    /// Gets true when the owner is signed in.
    pub fn wait(&self) -> oneshot::Receiver<bool> {
        let (sender, receiver) = oneshot::channel();
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(sender);
        receiver
    }

    pub fn end(&self, is_signed_in: bool) {
        let waiting = self.0.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(sign_in) = waiting {
            // It can have ended by itself, after five minutes.
            let _ = sign_in.send(is_signed_in);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
    use tokio::task::JoinHandle;

    struct Running {
        address: Url,
        answers: UnboundedReceiver<AuthCallback>,
        waiting: Arc<WaitingSignIn>,
        server: JoinHandle<bool>,
    }

    /// `end`: what the app says as soon as it has the answer. `None`: nothing.
    async fn run(end: Option<bool>) -> Running {
        let server = SignInServer::open_on([0]).await.unwrap();
        let address = server.address.clone();
        let waiting = Arc::new(WaitingSignIn::default());
        let is_signed_in = waiting.wait();
        let (sender, answers) = unbounded_channel();
        let app = waiting.clone();
        let hand_over = move |callback| {
            sender.send(callback).unwrap();
            if let Some(ok) = end {
                app.end(ok);
            }
        };
        Running {
            address,
            answers,
            waiting,
            server: tokio::spawn(server.run(hand_over, is_signed_in)),
        }
    }

    async fn connect(address: &Url) -> std::io::Result<TcpStream> {
        TcpStream::connect((Ipv4Addr::LOCALHOST, address.port().unwrap())).await
    }

    async fn send(address: &Url, request: &str) -> String {
        let mut browser = connect(address).await.unwrap();
        browser.write_all(request.as_bytes()).await.unwrap();
        let mut answer = String::new();
        browser.read_to_string(&mut answer).await.unwrap();
        answer
    }

    fn get(address: &Url, query: &str) -> String {
        format!(
            "GET {}{query} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAccept: text/html\r\n\r\n",
            address.path(),
            address.port().unwrap()
        )
    }

    fn code(text: &str) -> AuthCallback {
        AuthCallback {
            code: Some(text.into()),
            error: None,
        }
    }

    #[tokio::test]
    async fn the_tab_says_that_the_owner_is_signed_in_and_the_door_closes() {
        let mut running = run(Some(true)).await;
        let answer = send(&running.address, &get(&running.address, "?code=abc-1")).await;
        assert!(answer.starts_with("HTTP/1.1 200 OK\r\n"), "{answer}");
        assert!(answer.contains("You’re signed in to ArkaTasks."));
        assert!(answer.contains("You can close this tab."));
        assert!(!answer.contains("abc-1") && !answer.contains("{{"));
        assert!(answer.contains("default-src 'none'"));
        assert!(running.server.await.unwrap());
        assert_eq!(running.answers.recv().await, Some(code("abc-1")));
        assert!(connect(&running.address).await.is_err());
    }

    #[tokio::test]
    async fn the_tab_says_when_the_sign_in_did_not_finish() {
        for query in [
            "?error=access_denied&error_description=Cancelled",
            "?code=abc",
        ] {
            let mut running = run(Some(false)).await;
            let answer = send(&running.address, &get(&running.address, query)).await;
            assert!(answer.contains("Sign-in didn’t finish."), "{answer}");
            assert!(answer.contains("Try again in the app."));
            assert!(running.server.await.unwrap());
            assert!(running.answers.recv().await.is_some());
        }
    }

    #[tokio::test]
    async fn other_requests_get_nothing_and_do_not_end_the_wait() {
        let mut running = run(Some(true)).await;
        let address = running.address.clone();
        let good = get(&address, "?code=stolen");
        // A connection that says nothing must not keep the others waiting.
        let _silent = connect(&address).await.unwrap();
        for request in [
            good.replace(address.path(), "/favicon.ico"),
            good.replace(address.path(), "/auth-callback/guessed"),
            good.replace("?code=stolen", ""),
            good.replace("GET ", "POST "),
            good.replace("Host: 127.0.0.1", "Host: evil.example.com"),
            good.replace("Host:", "Not-Host:"),
        ] {
            let answer = send(&address, &request).await;
            assert!(answer.starts_with("HTTP/1.1 404 "), "{request} {answer}");
            assert!(!answer.contains("ArkaTasks"));
        }
        let endless = format!("GET / HTTP/1.1\r\nX: {}", "x".repeat(MOST_BYTES));
        let mut browser = connect(&address).await.unwrap();
        browser.write_all(endless.as_bytes()).await.unwrap();
        // It is cut off, with or without an error.
        assert_eq!(browser.read(&mut [0; 10]).await.unwrap_or(0), 0);
        assert!(running.answers.try_recv().is_err());

        let answer = send(&address, &get(&address, "?code=mine")).await;
        assert!(answer.contains("You’re signed in"));
        assert_eq!(running.answers.recv().await, Some(code("mine")));
    }

    #[tokio::test(start_paused = true)]
    async fn after_five_minutes_the_app_hears_that_nobody_came() {
        let mut running = run(Some(true)).await;
        assert!(!running.server.await.unwrap());
        let answer = running.answers.recv().await.unwrap();
        assert_eq!(answer.error.as_deref(), Some("no answer in five minutes"));
        assert_eq!(answer.code, None);
    }

    #[tokio::test]
    async fn the_tab_does_not_wait_for_ever() {
        let mut running = run(None).await;
        let address = running.address.clone();
        let tab = tokio::spawn(async move { send(&address, &get(&address, "?code=a")).await });
        // The request needs real time, the long wait does not.
        assert_eq!(running.answers.recv().await, Some(code("a")));
        tokio::time::pause();
        assert!(tab.await.unwrap().contains("Sign-in didn’t finish."));
    }

    #[tokio::test]
    async fn a_new_sign_in_closes_the_door_of_the_old_one() {
        let running = run(Some(true)).await;
        let _new = running.waiting.wait();
        assert!(!running.server.await.unwrap());
        assert!(connect(&running.address).await.is_err());
        let mut answers = running.answers;
        assert_eq!(answers.recv().await, None, "nobody hears about it");
    }

    #[tokio::test]
    async fn takes_the_first_free_port_and_only_on_this_computer() {
        let first = SignInServer::open_on([0]).await.unwrap();
        let taken = first.address.port().unwrap();
        let second = SignInServer::open_on([taken, 0]).await.unwrap();
        assert_ne!(second.address, first.address);
        assert_eq!(second.address.host_str(), Some("127.0.0.1"));
        assert!(second.listener.local_addr().unwrap().ip().is_loopback());
        assert!(SignInServer::open_on([taken]).await.is_none());
    }
}
