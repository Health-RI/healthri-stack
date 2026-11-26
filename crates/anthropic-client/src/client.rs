//! The one Anthropic call this server makes: `POST /v1/messages`, asking for an answer that
//! follows a JSON schema.
//!
//! It is plain HTTP rather than an SDK because there is no official Rust SDK. What is sent is
//! kept to what the request needs: the credential travels only in a header (see
//! [`crate::credentials`]), never in a URL or a log line, and nothing here logs a message or an
//! answer, only the token counts.

use std::{sync::Arc, time::Duration};

use reqwest::{
    StatusCode,
    header::{HeaderMap, HeaderValue},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use crate::{config::AnthropicConfig, credentials::Credentials, error::AnthropicError};

const VERSION_HEADER: &str = "anthropic-version";
/// The API version the request shapes below were written against.
const API_VERSION: &str = "2026-10-21";
const MESSAGES_PATH: &str = "v1/messages";
/// A medium-effort answer with thinking takes a while; past this something is stuck.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const STOP_REFUSAL: &str = "refusal";
const STOP_MAX_TOKENS: &str = "max_tokens";
const BLOCK_TEXT: &str = "text";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    User,
    Assistant,
}

/// One message of the conversation, as the API wants it.
#[derive(Debug, Clone, Serialize)]
pub struct Message {
    pub role: Role,
    pub content: String,
}

#[derive(Debug, Default, Deserialize)]
struct Usage {
    #[serde(default, rename = "input_tokens")]
    input: u64,
    #[serde(default, rename = "output_tokens")]
    output: u64,
    #[serde(default, rename = "cache_creation_input_tokens")]
    cache_write: u64,
    #[serde(default, rename = "cache_read_input_tokens")]
    cache_read: u64,
}

#[derive(Debug, Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Response {
    #[serde(default)]
    content: Vec<Block>,
    stop_reason: Option<String>,
    #[serde(default)]
    usage: Usage,
}

#[derive(Debug, Clone)]
pub struct AnthropicClient {
    http: reqwest::Client,
    endpoint: Url,
    credentials: Arc<Credentials>,
    model: String,
    effort: String,
    max_tokens: u32,
}

impl AnthropicClient {
    /// # Errors
    ///
    /// When a credential is not a valid header value or an HTTP client cannot be built.
    pub fn new(config: &AnthropicConfig) -> anyhow::Result<Self> {
        let mut headers = HeaderMap::new();
        headers.insert(VERSION_HEADER, HeaderValue::from_static(API_VERSION));
        Ok(Self {
            http: reqwest::Client::builder()
                .default_headers(headers)
                .timeout(REQUEST_TIMEOUT)
                .build()?,
            endpoint: config.base_url.join(MESSAGES_PATH)?,
            credentials: Arc::new(Credentials::new(&config.base_url, &config.credentials)?),
            model: config.model.clone(),
            effort: config.effort.clone(),
            max_tokens: config.max_tokens,
        })
    }

    /// Sends the conversation and returns the answer's text, which follows `schema`.
    ///
    /// # Errors
    ///
    /// [`AnthropicError`] when credentials cannot be had, the call fails, is refused, or is cut
    /// off.
    pub async fn complete(
        &self,
        system: &str,
        messages: &[Message],
        schema: &Value,
    ) -> Result<String, AnthropicError> {
        let body = json!({
            "model": self.model,
            "max_tokens": self.max_tokens,
            "system": system,
            "messages": messages,
            // The system prompt and templates repeat on every turn, so they are cached.
            "cache_control": {"type": "ephemeral"},
            "output_config": {
                "effort": self.effort,
                "format": {"type": "json_schema", "schema": schema},
            },
        });
        let answer = self.send(&body).await?;
        tracing::info!(
            input_tokens = answer.usage.input,
            output_tokens = answer.usage.output,
            cache_write_tokens = answer.usage.cache_write,
            cache_read_tokens = answer.usage.cache_read,
            "assistant usage"
        );
        match answer.stop_reason.as_deref() {
            Some(STOP_REFUSAL) => return Err(AnthropicError::Refused),
            Some(STOP_MAX_TOKENS) => return Err(AnthropicError::TooLong),
            _ => {}
        }
        answer
            .content
            .into_iter()
            .find(|block| block.kind == BLOCK_TEXT)
            .and_then(|block| block.text)
            .ok_or(AnthropicError::Malformed)
    }

    /// Posts `body`. A `401` for a token (as opposed to a key) is retried once with a new token,
    /// since a token can be revoked, or end a little early, while a key never gets better by
    /// asking again.
    async fn send(&self, body: &Value) -> Result<Response, AnthropicError> {
        let mut retried = false;
        loop {
            let (name, value) = self.credentials.header().await?;
            let response = self
                .http
                .post(self.endpoint.clone())
                .header(name, value.clone())
                .json(body)
                .send()
                .await?;
            let status = response.status();
            if status == StatusCode::UNAUTHORIZED
                && !retried
                && self.credentials.rejected(&value).await
            {
                tracing::warn!("Anthropic refused the access token, getting a new one");
                retried = true;
                continue;
            }
            if !status.is_success() {
                return Err(AnthropicError::Status(status.as_u16()));
            }
            return Ok(response.json().await?);
        }
    }
}
