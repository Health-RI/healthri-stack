//! Signing a Product Owner in to Atlassian: the OAuth 2.0 (3LO) authorization-code flow.
//!
//! Each person approves PO Box once, in their own Atlassian account, and tickets are then created
//! with their own token, so Jira shows them as the reporter without any shared Jira account or
//! password here. The app is registered at developer.atlassian.com; its client secret is the one
//! credential this server holds, and it is used only to trade a code or a refresh token for
//! tokens.
//!
//! Atlassian documents no PKCE for this flow, so the code is traded for tokens by the server (the
//! secret never reaches the browser), and `state` ties the callback to the person who asked.
//! Refresh tokens rotate: each refresh returns a new one and disables the old.

use std::time::Duration;

use serde::Deserialize;
use serde_json::json;
use url::Url;

use crate::config::{AtlassianConfig, Secret};

const AUTHORIZE_PATH: &str = "authorize";
const TOKEN_PATH: &str = "oauth/token";
const RESOURCES_PATH: &str = "oauth/token/accessible-resources";
/// Jira's own "who am I", under the site's address; it needs the `read:jira-user` scope.
const IDENTITY_PATH: &str = "rest/api/3/myself";
const AUDIENCE: &str = "api.atlassian.com";
const PROMPT: &str = "consent";
const GRANT_CODE: &str = "authorization_code";
const GRANT_REFRESH: &str = "refresh_token";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, thiserror::Error)]
pub enum AtlassianError {
    #[error("the request to Atlassian failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("Atlassian answered with status {0}")]
    Status(u16),
    /// The code or refresh token was refused: used, expired or revoked. The person has to sign in
    /// again.
    #[error("Atlassian refused the grant")]
    Rejected,
    #[error("the Jira site is not one of the person's Atlassian sites")]
    NoSite,
    #[error("Atlassian's answer was not in the expected shape")]
    Malformed,
}

/// What a token request returns.
#[derive(Debug)]
pub struct Tokens {
    pub access: Secret,
    /// Absent when the app was not granted `offline_access`; then the person signs in again when
    /// the access token runs out.
    pub refresh: Option<Secret>,
    pub expires_in: Duration,
}

/// Who the person is in Atlassian.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    /// Their Atlassian account id: stable, and what everything of theirs here is kept under.
    pub account_id: String,
    pub display_name: String,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: u64,
}

#[derive(Debug, Deserialize)]
struct Resource {
    id: String,
    url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IdentityResponse {
    account_id: String,
    display_name: String,
}

#[derive(Debug, Clone)]
pub struct AtlassianClient {
    http: reqwest::Client,
    config: AtlassianConfig,
}

impl AtlassianClient {
    /// # Errors
    ///
    /// When the HTTP client cannot be built.
    pub fn new(config: &AtlassianConfig) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .build()?,
            config: config.clone(),
        })
    }

    /// Where to send the person's browser to approve PO Box. `state` comes back on the callback.
    ///
    /// # Panics
    ///
    /// Never: the paths are constants and the base is a validated origin.
    #[must_use]
    pub fn authorize_url(&self, state: &str) -> Url {
        #[allow(clippy::expect_used)] // A constant path on a validated origin always joins.
        let mut url = self
            .config
            .auth_base_url
            .join(AUTHORIZE_PATH)
            .expect("a constant path joins an origin");
        url.query_pairs_mut()
            .append_pair("audience", AUDIENCE)
            .append_pair("client_id", &self.config.client_id)
            .append_pair("scope", &self.config.scopes)
            .append_pair("redirect_uri", self.config.redirect_uri.as_str())
            .append_pair("state", state)
            .append_pair("response_type", "code")
            .append_pair("prompt", PROMPT);
        url
    }

    async fn token(&self, body: serde_json::Value) -> Result<Tokens, AtlassianError> {
        let url = self
            .config
            .auth_base_url
            .join(TOKEN_PATH)
            .map_err(|_| AtlassianError::Malformed)?;
        let response = self.http.post(url).json(&body).send().await?;
        let status = response.status();
        if matches!(status.as_u16(), 400 | 401 | 403) {
            return Err(AtlassianError::Rejected);
        }
        if !status.is_success() {
            return Err(AtlassianError::Status(status.as_u16()));
        }
        let parsed: TokenResponse = response
            .json()
            .await
            .map_err(|_| AtlassianError::Malformed)?;
        Ok(Tokens {
            access: Secret::new(parsed.access_token),
            refresh: parsed.refresh_token.map(Secret::new),
            expires_in: Duration::from_secs(parsed.expires_in),
        })
    }

    /// Trades the code from the callback for tokens.
    ///
    /// # Errors
    ///
    /// [`AtlassianError::Rejected`] for a code that is used, expired or wrong, others when
    /// Atlassian cannot be reached.
    pub async fn exchange_code(&self, code: &str) -> Result<Tokens, AtlassianError> {
        self.token(json!({
            "grant_type": GRANT_CODE,
            "client_id": self.config.client_id,
            "client_secret": self.config.client_secret.expose(),
            "code": code,
            "redirect_uri": self.config.redirect_uri.as_str(),
        }))
        .await
    }

    /// Trades a refresh token for new tokens; the refresh token used is disabled.
    ///
    /// # Errors
    ///
    /// [`AtlassianError::Rejected`] for a refresh token that is used, expired or revoked.
    pub async fn refresh(&self, refresh_token: &Secret) -> Result<Tokens, AtlassianError> {
        self.token(json!({
            "grant_type": GRANT_REFRESH,
            "client_id": self.config.client_id,
            "client_secret": self.config.client_secret.expose(),
            "refresh_token": refresh_token.expose(),
        }))
        .await
    }

    /// The cloud id of the configured Jira site, among the sites the token can reach.
    ///
    /// # Errors
    ///
    /// [`AtlassianError::NoSite`] when the person has no access to the configured site.
    pub async fn cloud_id(&self, access_token: &Secret) -> Result<String, AtlassianError> {
        let url = self
            .config
            .api_base_url
            .join(RESOURCES_PATH)
            .map_err(|_| AtlassianError::Malformed)?;
        let response = self
            .http
            .get(url)
            .bearer_auth(access_token.expose())
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(AtlassianError::Status(response.status().as_u16()));
        }
        let resources: Vec<Resource> = response
            .json()
            .await
            .map_err(|_| AtlassianError::Malformed)?;
        resources
            .into_iter()
            .find(|resource| {
                Url::parse(&resource.url)
                    .is_ok_and(|url| url.origin() == self.config.site_url.origin())
            })
            .map(|resource| resource.id)
            .ok_or(AtlassianError::NoSite)
    }

    /// Who the token belongs to, as the Jira site knows them.
    ///
    /// # Errors
    ///
    /// [`AtlassianError`] when Atlassian cannot be asked or answers oddly.
    pub async fn identity(
        &self,
        access_token: &Secret,
        cloud_id: &str,
    ) -> Result<Identity, AtlassianError> {
        let url = self
            .config
            .api_base_url
            .join(&format!("ex/jira/{cloud_id}/{IDENTITY_PATH}"))
            .map_err(|_| AtlassianError::Malformed)?;
        let response = self
            .http
            .get(url)
            .bearer_auth(access_token.expose())
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(AtlassianError::Status(response.status().as_u16()));
        }
        let identity: IdentityResponse = response
            .json()
            .await
            .map_err(|_| AtlassianError::Malformed)?;
        Ok(Identity {
            account_id: identity.account_id,
            display_name: identity.display_name,
        })
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    fn client() -> AtlassianClient {
        AtlassianClient::new(&AtlassianConfig {
            site_url: Url::parse("https://example.atlassian.net").expect("valid"),
            auth_base_url: Url::parse("https://auth.example").expect("valid"),
            api_base_url: Url::parse("https://api.example").expect("valid"),
            client_id: "the-client".to_owned(),
            client_secret: Secret::new("the-secret".to_owned()),
            redirect_uri: Url::parse("https://po-box.example/oauth/atlassian/callback")
                .expect("valid"),
            scopes: "read:jira-work read:jira-user offline_access".to_owned(),
            client_url: Url::parse("https://po-box.example").expect("valid"),
        })
        .expect("builds")
    }

    #[test]
    fn the_authorize_url_carries_everything_atlassian_requires_and_no_secret() {
        let url = client().authorize_url("state-123");
        assert_eq!(url.origin().ascii_serialization(), "https://auth.example");
        assert_eq!(url.path(), "/authorize");
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(query["audience"], "api.atlassian.com");
        assert_eq!(query["client_id"], "the-client");
        assert_eq!(query["response_type"], "code");
        assert_eq!(query["prompt"], "consent");
        assert_eq!(query["state"], "state-123");
        assert_eq!(
            query["redirect_uri"],
            "https://po-box.example/oauth/atlassian/callback"
        );
        // Exactly the configured scopes: what the app has been given is for the operator to say.
        assert_eq!(
            query["scope"],
            "read:jira-work read:jira-user offline_access"
        );
        assert!(!url.as_str().contains("the-secret"));
    }
}
