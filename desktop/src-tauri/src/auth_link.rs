//! Google sign-in through the system browser. Google refuses to sign in inside an app
//! window, so the app opens the sign-in page in the default browser. Supabase sends the result
//! to the app's own address on this computer (`sign_in_server.rs`), or to
//! `arkatasks://auth-callback?code=...` when that address is not free. The code is useless
//! without the PKCE verifier that stays in this app's web view.

use std::sync::Mutex;

use serde::Serialize;
use url::Url;

use crate::config::web_url;

pub const SCHEME: &str = "arkatasks";
const HOST: &str = "auth-callback";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AuthCallback {
    pub code: Option<String>,
    pub error: Option<String>,
}

/// Where the answer goes when the app has no address of its own.
pub fn deep_link() -> String {
    format!("{SCHEME}://{HOST}")
}

impl AuthCallback {
    pub fn failed(reason: &str) -> Self {
        Self {
            code: None,
            error: Some(reason.to_owned()),
        }
    }

    /// Reads one deep link. Anything that is not our sign-in answer is ignored: any program
    /// or web page can open an `arkatasks://` link.
    pub fn parse(url: &Url) -> Option<Self> {
        let is_ours = url.scheme() == SCHEME && url.host_str() == Some(HOST);
        is_ours.then(|| Self::from_query(url)).flatten()
    }

    /// The code or the error at the end of an address. `None`: it has neither.
    pub fn from_query(url: &Url) -> Option<Self> {
        let value = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.chars().take(500).collect::<String>())
                .filter(|value| !value.is_empty())
        };
        let code = value("code").filter(|code| {
            code.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        });
        let error = value("error_description").or_else(|| value("error"));
        (code.is_some() || error.is_some()).then_some(Self { code, error })
    }
}

/// Checks the page the app is about to open: only the sign-in page of the Supabase project
/// this app is connected to.
pub fn check_sign_in_url(text: &str, supabase_url: Option<&str>) -> Result<Url, String> {
    let refuse = || "This is not the sign-in page of your Supabase project.".to_owned();
    let url = web_url(text).map_err(|_| refuse())?;
    let project = supabase_url
        .and_then(|base| web_url(base).ok())
        .ok_or("This app is not connected to Supabase yet.")?;
    let same_server = url.origin() == project.origin();
    if same_server && url.path() == "/auth/v1/authorize" {
        Ok(url)
    } else {
        Err(refuse())
    }
}

/// The last sign-in answer that the web view has not picked up yet.
#[derive(Default)]
pub struct PendingCallback(Mutex<Option<AuthCallback>>);

impl PendingCallback {
    pub fn put(&self, callback: AuthCallback) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(callback);
    }
    pub fn take(&self) -> Option<AuthCallback> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Option<AuthCallback> {
        AuthCallback::parse(&Url::parse(text).unwrap())
    }

    #[test]
    fn reads_the_code_or_the_error() {
        let ok = parse("arkatasks://auth-callback?code=3f1c-22_a.b").unwrap();
        assert_eq!(ok.code.as_deref(), Some("3f1c-22_a.b"));
        // Some browsers add a slash after the host.
        assert!(parse("arkatasks://auth-callback/?code=abc").is_some());
        let refused =
            parse("arkatasks://auth-callback?error=access_denied&error_description=User+cancelled")
                .unwrap();
        assert_eq!(refused.error.as_deref(), Some("User cancelled"));
    }

    #[test]
    fn ignores_every_other_link() {
        for link in [
            "arkatasks://something-else?code=abc",
            "https://auth-callback/?code=abc",
            "arkatasks://auth-callback",
            "arkatasks://auth-callback?code=",
            "arkatasks://auth-callback?code=%3Cscript%3E",
        ] {
            assert_eq!(parse(link), None, "{link}");
        }
    }

    #[test]
    fn opens_only_the_projects_own_sign_in_page() {
        let project = Some("https://project.example.com");
        let good = "https://project.example.com/auth/v1/authorize?provider=google";
        assert!(check_sign_in_url(good, project).is_ok());
        for bad in [
            "https://evil.example.com/auth/v1/authorize",
            "https://project.example.com.evil.example.com/auth/v1/authorize",
            "https://project.example.com/other",
            "file:///C:/Windows/System32/calc.exe",
            "http://project.example.com/auth/v1/authorize",
        ] {
            assert!(check_sign_in_url(bad, project).is_err(), "{bad}");
        }
        assert!(check_sign_in_url(good, None).is_err());
    }

    #[test]
    fn an_answer_is_handed_over_once() {
        let pending = PendingCallback::default();
        pending.put(parse("arkatasks://auth-callback?code=abc").unwrap());
        assert!(pending.take().is_some());
        assert!(pending.take().is_none());
    }
}
