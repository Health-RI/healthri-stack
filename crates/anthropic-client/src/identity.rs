//! The first half of workload identity federation: asking the Azure platform who this container
//! is, in the form of a short-lived Entra ID token (a JWT) for one audience.
//!
//! On Azure Container Apps the platform injects `IDENTITY_ENDPOINT` and `IDENTITY_HEADER` into the
//! container. A `GET` to the endpoint, carrying the header, returns a token for the managed
//! identity attached to the app. The token proves nothing to Anthropic by itself: the federation
//! rule (see [`crate::federation`]) decides whether an identity like this one may get access.

use std::time::Duration;

use reqwest::header::{HeaderName, HeaderValue};
use serde::Deserialize;

use crate::{config::IdentityConfig, error::AuthError, secret::Secret};

const IDENTITY_HEADER_NAME: HeaderName = HeaderName::from_static("x-identity-header");
/// The version of the Container Apps / App Service managed identity protocol.
const IDENTITY_API_VERSION: &str = "2019-08-01";
/// The endpoint is local to the container; past this something is wrong.
const IDENTITY_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Deserialize)]
struct IdentityToken {
    access_token: String,
}

#[derive(Debug)]
pub struct ManagedIdentity {
    http: reqwest::Client,
    endpoint: url::Url,
    header: HeaderValue,
    audience: String,
    client_id: Option<String>,
}

impl ManagedIdentity {
    /// # Errors
    ///
    /// When the header value is not a valid header value or the HTTP client cannot be built.
    pub fn new(config: &IdentityConfig) -> anyhow::Result<Self> {
        let mut header = HeaderValue::from_str(config.header.expose())?;
        // Hides the value from `Debug` output and from HTTP/2 header compression tables.
        header.set_sensitive(true);
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(IDENTITY_TIMEOUT)
                .build()?,
            endpoint: config.endpoint.clone(),
            header,
            audience: config.audience.clone(),
            client_id: config.client_id.clone(),
        })
    }

    /// A fresh identity token for the configured audience.
    ///
    /// # Errors
    ///
    /// [`AuthError`] when the endpoint is unreachable, refuses, or answers without a token.
    pub async fn token(&self) -> Result<Secret, AuthError> {
        let mut url = self.endpoint.clone();
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("api-version", IDENTITY_API_VERSION);
            query.append_pair("resource", &self.audience);
            if let Some(client_id) = &self.client_id {
                query.append_pair("client_id", client_id);
            }
        }
        let response = self
            .http
            .get(url)
            .header(IDENTITY_HEADER_NAME, self.header.clone())
            .send()
            .await
            .map_err(|error| AuthError::IdentityUnreachable(error.without_url()))?;
        let status = response.status();
        if !status.is_success() {
            return Err(AuthError::IdentityStatus(status.as_u16()));
        }
        let body: IdentityToken = response
            .json()
            .await
            .map_err(|_| AuthError::IdentityMalformed)?;
        if body.access_token.trim().is_empty() {
            return Err(AuthError::IdentityMalformed);
        }
        Ok(Secret::new(body.access_token))
    }
}
