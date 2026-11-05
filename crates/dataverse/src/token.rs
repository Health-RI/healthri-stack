use std::{
    fmt,
    future::Future,
    time::{Duration, Instant},
};

use reqwest::StatusCode;
use serde::Deserialize;
use tokio::sync::Mutex;
use url::Url;

/// Why an access token could not be obtained. No response body is kept: a token endpoint's error
/// text can name the application or tenant, and this ends up in logs.
#[derive(Debug, thiserror::Error)]
pub enum TokenError {
    #[error("the token request could not be completed")]
    Request(#[source] reqwest::Error),
    #[error("the token endpoint refused the credentials: {0}")]
    Rejected(StatusCode),
    #[error("the token endpoint sent a response this client could not read")]
    Malformed(#[source] reqwest::Error),
}

/// Where a [`crate::Client`] gets the bearer token for each request.
///
/// A trait rather than a concrete type so production uses [`ClientCredentials`] (Microsoft Entra)
/// while a test can hand in a fixed token with [`StaticToken`].
pub trait TokenProvider: Send + Sync {
    /// A token valid right now.
    fn token(&self) -> impl Future<Output = Result<String, TokenError>> + Send;
}

/// A token that never changes.
#[derive(Clone)]
pub struct StaticToken(pub String);

impl fmt::Debug for StaticToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("StaticToken(<redacted>)")
    }
}

impl TokenProvider for StaticToken {
    fn token(&self) -> impl Future<Output = Result<String, TokenError>> + Send {
        std::future::ready(Ok(self.0.clone()))
    }
}

/// An `OAuth2` client-credentials registration: an application, not a user, so the server acts on
/// Dataverse as itself and decides what each Keycloak user may see.
#[derive(Clone)]
pub struct ClientCredentialsConfig {
    /// The token endpoint, e.g. `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`.
    pub token_url: Url,
    pub client_id: String,
    pub client_secret: String,
    /// The permission being requested, `<environment URL>/.default` for Dataverse.
    pub scope: String,
}

impl fmt::Debug for ClientCredentialsConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ClientCredentialsConfig")
            .field("token_url", &self.token_url)
            .field("client_id", &self.client_id)
            .field("client_secret", &"<redacted>")
            .field("scope", &self.scope)
            .finish()
    }
}

/// Entra answers with `expires_in` seconds; a token is renewed this long before that, so a
/// request never goes out with one about to lapse.
const REFRESH_MARGIN: Duration = Duration::from_secs(60);

const GRANT_TYPE: &str = "client_credentials";

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
}

#[derive(Debug)]
struct CachedToken {
    value: String,
    renew_at: Instant,
}

/// Fetches and caches a client-credentials token, renewing it shortly before it expires.
#[derive(Debug)]
pub struct ClientCredentials {
    http: reqwest::Client,
    config: ClientCredentialsConfig,
    cached: Mutex<Option<CachedToken>>,
}

impl ClientCredentials {
    #[must_use]
    pub const fn new(http: reqwest::Client, config: ClientCredentialsConfig) -> Self {
        Self {
            http,
            config,
            cached: Mutex::const_new(None),
        }
    }

    async fn fetch(&self) -> Result<CachedToken, TokenError> {
        let response = self
            .http
            .post(self.config.token_url.clone())
            .form(&[
                ("grant_type", GRANT_TYPE),
                ("client_id", self.config.client_id.as_str()),
                ("client_secret", self.config.client_secret.as_str()),
                ("scope", self.config.scope.as_str()),
            ])
            .send()
            .await
            .map_err(|error| TokenError::Request(error.without_url()))?;
        if !response.status().is_success() {
            return Err(TokenError::Rejected(response.status()));
        }
        let granted: TokenResponse = response
            .json()
            .await
            .map_err(|error| TokenError::Malformed(error.without_url()))?;
        let lifetime = Duration::from_secs(granted.expires_in).saturating_sub(REFRESH_MARGIN);
        Ok(CachedToken {
            value: granted.access_token,
            renew_at: Instant::now() + lifetime,
        })
    }
}

impl TokenProvider for ClientCredentials {
    async fn token(&self) -> Result<String, TokenError> {
        // Held across the fetch on purpose: concurrent callers wait for the one request in
        // flight instead of each asking Entra for a token of their own.
        let mut cached = self.cached.lock().await;
        if let Some(token) = cached
            .as_ref()
            .filter(|token| Instant::now() < token.renew_at)
        {
            return Ok(token.value.clone());
        }
        let fresh = self.fetch().await?;
        let value = fresh.value.clone();
        *cached = Some(fresh);
        drop(cached);
        Ok(value)
    }
}
