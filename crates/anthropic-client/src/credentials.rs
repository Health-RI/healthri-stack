//! What the client puts on each request to say who it is: one place that knows the two ways of
//! doing it, so the request code in [`crate::client`] does not.

use reqwest::header::{AUTHORIZATION, HeaderName, HeaderValue};
use url::Url;

use crate::{config::CredentialsConfig, error::AuthError, federation::Federation};

const API_KEY_HEADER: HeaderName = HeaderName::from_static("x-api-key");

#[derive(Debug)]
pub enum Credentials {
    /// A long-lived key, which is the same on every request.
    ApiKey(HeaderValue),
    /// Short-lived access tokens, exchanged for as needed.
    Federation(Box<Federation>),
}

impl Credentials {
    /// # Errors
    ///
    /// When the key is not a valid header value or a client cannot be built.
    pub fn new(base_url: &Url, config: &CredentialsConfig) -> anyhow::Result<Self> {
        Ok(match config {
            CredentialsConfig::ApiKey(key) => {
                let mut value = HeaderValue::from_str(key.expose())?;
                // Hides the value from `Debug` output and from HTTP/2 header compression tables.
                value.set_sensitive(true);
                Self::ApiKey(value)
            }
            CredentialsConfig::Federation(config) => {
                Self::Federation(Box::new(Federation::new(base_url, config)?))
            }
        })
    }

    /// The header to send with the next request.
    ///
    /// # Errors
    ///
    /// [`AuthError`] when a token is needed and cannot be had.
    pub async fn header(&self) -> Result<(HeaderName, HeaderValue), AuthError> {
        match self {
            Self::ApiKey(value) => Ok((API_KEY_HEADER, value.clone())),
            Self::Federation(federation) => Ok((AUTHORIZATION, federation.authorization().await?)),
        }
    }

    /// Called when Anthropic answered `401` to a request sent with `sent`. Returns whether trying
    /// once more with fresh credentials can help: it can for a token (which may have been revoked
    /// or ended early), not for a key.
    pub async fn rejected(&self, sent: &HeaderValue) -> bool {
        match self {
            Self::ApiKey(_) => false,
            Self::Federation(federation) => {
                federation.forget(sent).await;
                true
            }
        }
    }
}
