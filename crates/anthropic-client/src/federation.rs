//! The second half of workload identity federation: trading the Entra identity token for an
//! Anthropic access token, and keeping that access token fresh.
//!
//! `POST /v1/oauth/token` takes the identity token as an RFC 7523 JWT-bearer assertion, plus the
//! federation rule, organization and workspace it is for. The answer is a bearer token that lives
//! for the rule's `token_lifetime_seconds` and cannot be refreshed: when it nears its end the
//! exchange is simply done again with a fresh identity token.
//!
//! # Why the cache holds a lock across the exchange
//!
//! Many chat turns can arrive at once. If each saw a stale token and exchanged, the server would
//! make a burst of identical exchanges (and some issuers accept an identity token only once). The
//! lock makes the first caller do the exchange while the rest wait for its result.
//!
//! # When a refresh fails
//!
//! A token is renewed [`REFRESH_MARGIN`] before it ends. If that renewal fails but the token still
//! has more than [`MANDATORY_MARGIN`] left, the old one keeps being used, so a short outage of the
//! identity endpoint or of Anthropic's exchange does not stop chat turns that would have worked.
//! Under the mandatory margin the failure is returned.

use std::time::Duration;

use reqwest::header::HeaderValue;
use serde::{Deserialize, Serialize};
use tokio::{sync::Mutex, time::Instant};
use url::Url;

use crate::{config::FederationConfig, error::AuthError, identity::ManagedIdentity};

const EXCHANGE_PATH: &str = "v1/oauth/token";
/// RFC 7523's grant type, which is what Anthropic's exchange takes.
const JWT_BEARER_GRANT: &str = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const TOKEN_TYPE_BEARER: &str = "Bearer";
const BEARER_PREFIX: &str = "Bearer ";
/// Renewing starts this long before the token ends. It is the margin Anthropic's SDKs use.
const REFRESH_MARGIN: Duration = Duration::from_secs(120);
/// Below this a token is not trusted to survive the request that would use it.
const MANDATORY_MARGIN: Duration = Duration::from_secs(30);
const EXCHANGE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize)]
struct ExchangeRequest<'a> {
    grant_type: &'static str,
    assertion: &'a str,
    federation_rule_id: &'a str,
    organization_id: &'a str,
    workspace_id: &'a str,
}

#[derive(Deserialize)]
struct ExchangeResponse {
    access_token: String,
    token_type: String,
    expires_in: u64,
}

#[derive(Debug)]
struct Cached {
    header: HeaderValue,
    expires_at: Instant,
}

#[derive(Debug)]
pub struct Federation {
    http: reqwest::Client,
    exchange_url: Url,
    rule_id: String,
    organization_id: String,
    workspace_id: String,
    identity: ManagedIdentity,
    cache: Mutex<Option<Cached>>,
}

impl Federation {
    /// # Errors
    ///
    /// When a client cannot be built from the configuration.
    pub fn new(base_url: &Url, config: &FederationConfig) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(EXCHANGE_TIMEOUT)
                .build()?,
            exchange_url: base_url.join(EXCHANGE_PATH)?,
            rule_id: config.rule_id.clone(),
            organization_id: config.organization_id.clone(),
            workspace_id: config.workspace_id.clone(),
            identity: ManagedIdentity::new(&config.identity)?,
            cache: Mutex::new(None),
        })
    }

    /// The `Authorization` header value to send now: the cached access token, or a fresh one.
    ///
    /// # Errors
    ///
    /// [`AuthError`] when a token is needed and cannot be had.
    pub async fn authorization(&self) -> Result<HeaderValue, AuthError> {
        let mut cache = self.cache.lock().await;
        let now = Instant::now();
        if let Some(cached) = cache.as_ref()
            && cached.expires_at > now + REFRESH_MARGIN
        {
            return Ok(cached.header.clone());
        }
        match self.exchange().await {
            Ok(fresh) => {
                let header = fresh.header.clone();
                *cache = Some(fresh);
                Ok(header)
            }
            Err(error) => match cache.as_ref() {
                Some(cached) if cached.expires_at > now + MANDATORY_MARGIN => {
                    tracing::warn!(%error, "renewing the Anthropic access token failed, using the current one");
                    Ok(cached.header.clone())
                }
                _ => Err(error),
            },
        }
    }

    /// Forgets `sent` because Anthropic refused it (revoked, or ended early), so the next
    /// [`authorization`](Self::authorization) exchanges anew. Only if `sent` is still the cached
    /// token: when another request already replaced it, that newer token is left alone.
    pub async fn forget(&self, sent: &HeaderValue) {
        let mut cache = self.cache.lock().await;
        if cache.as_ref().is_some_and(|cached| cached.header == *sent) {
            *cache = None;
        }
    }

    async fn exchange(&self) -> Result<Cached, AuthError> {
        let assertion = self.identity.token().await?;
        let response = self
            .http
            .post(self.exchange_url.clone())
            .json(&ExchangeRequest {
                grant_type: JWT_BEARER_GRANT,
                assertion: assertion.expose(),
                federation_rule_id: &self.rule_id,
                organization_id: &self.organization_id,
                workspace_id: &self.workspace_id,
            })
            .send()
            .await
            .map_err(|error| AuthError::ExchangeTransport(error.without_url()))?;
        let status = response.status();
        if !status.is_success() {
            // Anthropic answers most failures with the same opaque `401`; the cause is only in
            // the Console's authentication history.
            return Err(AuthError::ExchangeStatus(status.as_u16()));
        }
        let granted: ExchangeResponse = response
            .json()
            .await
            .map_err(|_| AuthError::ExchangeMalformed)?;
        if !granted.token_type.eq_ignore_ascii_case(TOKEN_TYPE_BEARER)
            || granted.access_token.trim().is_empty()
        {
            return Err(AuthError::ExchangeMalformed);
        }
        let mut header = HeaderValue::from_str(&format!("{BEARER_PREFIX}{}", granted.access_token))
            .map_err(|_| AuthError::ExchangeMalformed)?;
        // Hides the value from `Debug` output and from HTTP/2 header compression tables.
        header.set_sensitive(true);
        Ok(Cached {
            header,
            expires_at: Instant::now() + Duration::from_secs(granted.expires_in),
        })
    }
}
