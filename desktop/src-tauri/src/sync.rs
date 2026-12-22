//! One sync: password, log in, list places, map them, save them in one transaction.
//! One login failing never stops the others, and a failure never changes a place.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use uuid::Uuid;

use crate::credentials::CredentialStore;
use crate::krossbooking::{HotelId, KbError, KbProperty, KrossbookingClient, Login};
use crate::mapping::map_properties;
use crate::supabase::{AccessToken, Account, CloudApi, CloudError, Started, SyncCounts};

/// The result of one login, ready to show in Settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AccountResult {
    pub account_id: Uuid,
    pub label: String,
    pub ok: bool,
    #[serde(flatten)]
    pub counts: SyncCounts,
    /// Why it failed, in plain words.
    pub error: Option<String>,
}

#[derive(Debug, thiserror::Error)]
enum SyncError {
    #[error("{0}")]
    Krossbooking(#[from] KbError),
    #[error("{0}")]
    Cloud(#[from] CloudError),
    #[error("{0}")]
    Password(String),
    #[error("No password is saved for this login on this computer. Use \"Change password\".")]
    NoPassword,
}

pub struct SyncService {
    krossbooking: Arc<dyn KrossbookingClient>,
    credentials: Arc<dyn CredentialStore>,
    cloud: Arc<dyn CloudApi>,
    limiter: RateLimiter,
    /// One sync at a time: the one on app start and a tap on "Sync now" must not overlap.
    running: tokio::sync::Mutex<()>,
}

impl SyncService {
    pub fn new(
        krossbooking: Arc<dyn KrossbookingClient>,
        credentials: Arc<dyn CredentialStore>,
        cloud: Arc<dyn CloudApi>,
        shortest_gap: Duration,
    ) -> Self {
        Self {
            krossbooking,
            credentials,
            cloud,
            limiter: RateLimiter::new(shortest_gap),
            running: tokio::sync::Mutex::new(()),
        }
    }

    /// Syncs every login that is switched on.
    pub async fn sync_all(&self, token: &AccessToken) -> Result<Vec<AccountResult>, CloudError> {
        let _one_at_a_time = self.running.lock().await;
        let accounts = self.cloud.enabled_accounts(token).await?;
        let mut results = Vec::with_capacity(accounts.len());
        for account in accounts {
            results.push(self.run(token, account).await);
        }
        Ok(results)
    }

    pub async fn sync_account(
        &self,
        token: &AccessToken,
        account_id: Uuid,
    ) -> Result<AccountResult, CloudError> {
        let _one_at_a_time = self.running.lock().await;
        let account = self.cloud.account(token, account_id).await?;
        Ok(self.run(token, account).await)
    }

    async fn run(&self, token: &AccessToken, account: Account) -> AccountResult {
        let result = |outcome: Result<SyncCounts, String>| AccountResult {
            account_id: account.id,
            label: account.label.clone(),
            ok: outcome.is_ok(),
            counts: *outcome.as_ref().unwrap_or(&SyncCounts::default()),
            error: outcome.err(),
        };
        if let Err(wait) = self.limiter.start(account.id) {
            return result(Err(format!(
                "This login was synced less than a minute ago. Try again in {} seconds.",
                wait.as_secs().max(1)
            )));
        }

        let started = Started::now();
        match self.pull_and_save(token, &account, &started).await {
            Ok(counts) => {
                tracing::info!(account = %account.id, ?counts, "sync saved");
                result(Ok(counts))
            }
            Err(error) => {
                let message = error.to_string();
                tracing::warn!(account = %account.id, error = %message, "sync failed");
                let report = self
                    .cloud
                    .report_error(token, account.id, &message, &started)
                    .await;
                if let Err(error) = report {
                    tracing::warn!(%error, "could not save the sync error");
                }
                result(Err(message))
            }
        }
    }

    async fn pull_and_save(
        &self,
        token: &AccessToken,
        account: &Account,
        started: &Started,
    ) -> Result<SyncCounts, SyncError> {
        let password = self
            .credentials
            .load(account.id)
            .map_err(SyncError::Password)?
            .ok_or(SyncError::NoPassword)?;
        let login = Login {
            hotel: HotelId::parse(&account.hotel_id)?,
            username: account.username.clone(),
            password,
        };
        let rows = map_properties(&self.pull(&login).await?)?;
        Ok(self
            .cloud
            .apply_sync(token, account.id, &rows, started)
            .await?)
    }

    /// Logs in and lists the places. If the session has ended by then, logs in once more.
    async fn pull(&self, login: &Login) -> Result<Vec<KbProperty>, KbError> {
        let session = self.krossbooking.login(login).await?;
        match self
            .krossbooking
            .list_properties(&login.hotel, &session)
            .await
        {
            Err(KbError::TokenExpired) => {
                let session = self.krossbooking.login(login).await?;
                self.krossbooking
                    .list_properties(&login.hotel, &session)
                    .await
            }
            result => result,
        }
    }
}

/// At most one sync per login in `gap`.
struct RateLimiter {
    gap: Duration,
    last: Mutex<HashMap<Uuid, Instant>>,
}

impl RateLimiter {
    fn new(gap: Duration) -> Self {
        Self {
            gap,
            last: Mutex::default(),
        }
    }

    /// Starts now, or says how long to wait.
    fn start(&self, account: Uuid) -> Result<(), Duration> {
        let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if let Some(before) = last.get(&account) {
            let passed = now.duration_since(*before);
            if passed < self.gap {
                return Err(self.gap - passed);
            }
        }
        last.insert(account, now);
        Ok(())
    }
}

#[cfg(test)]
mod tests;
