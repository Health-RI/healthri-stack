//! The one Anthropic call this server makes: `POST /v1/messages`, asking for an answer that
//! follows a JSON schema.
//!
//! It is plain HTTP rather than an SDK because there is no official Rust SDK. What is sent is
//! kept to what the request needs: the key travels only in the `x-api-key` header, never in a
//! URL or a log line, and nothing here logs a message or an answer, only the token counts.

use std::time::{Duration, Instant};

use reqwest::header::{HeaderMap, HeaderValue};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use crate::{config::AnthropicConfig, token_usage::TokenUsage};

const API_KEY_HEADER: &str = "x-api-key";
const VERSION_HEADER: &str = "anthropic-version";
/// The API version the request shapes below were written against.
const API_VERSION: &str = "2026-10-21";
const MESSAGES_PATH: &str = "v1/messages";
/// A medium-effort answer with thinking takes a while; past this something is stuck.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const STOP_REFUSAL: &str = "refusal";
const STOP_MAX_TOKENS: &str = "max_tokens";
const BLOCK_TEXT: &str = "text";
const CACHE_TYPE: &str = "ephemeral";
/// How long the API keeps the cached prompt after its last use. The API offers two lengths, five
/// minutes and one hour, nothing between. A Product Owner thinks, answers a colleague and comes
/// back; with five minutes the next turn would often pay to write the whole prompt again, and with
/// an hour it reads it at a tenth of the price. The cost is a larger write (twice the input price
/// instead of 1.25 times), paid once per hour of use. The cache only affects price and speed:
/// the prompt is rebuilt from what the server holds on every turn, so nothing the assistant knows
/// depends on it.
const CACHE_TTL: &str = "1h";

#[derive(Debug, thiserror::Error)]
pub enum AnthropicError {
    #[error("the request to the Anthropic API failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("the Anthropic API answered with status {0}")]
    Status(u16),
    #[error("the model refused to answer")]
    Refused,
    #[error("the answer was cut off at the token limit")]
    TooLong,
    #[error("the answer had no text in the expected shape")]
    Malformed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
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

/// What a successful call returns.
#[derive(Debug)]
pub struct Completion {
    /// The answer's text, which follows the schema the call asked for.
    pub text: String,
    /// What the call cost in tokens.
    pub usage: TokenUsage,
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
    usage: TokenUsage,
}

/// The shape of an error answer, `{"type": "error", "error": {"type": "...", "message": "..."}}`;
/// only the inner `type` is read.
#[derive(Debug, Deserialize)]
struct ErrorBody {
    error: ErrorDetail,
}

#[derive(Debug, Deserialize)]
struct ErrorDetail {
    #[serde(rename = "type")]
    kind: String,
}

fn elapsed_ms(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// Logs how a call that never got an answer ended (a timeout, a dropped connection) and when,
/// then hands the error on.
fn log_transport_failure(error: reqwest::Error, started: Instant) -> AnthropicError {
    tracing::warn!(
        timed_out = error.is_timeout(),
        connect_failed = error.is_connect(),
        elapsed_ms = elapsed_ms(started),
        "the Anthropic call got no answer"
    );
    AnthropicError::Transport(error)
}

#[derive(Debug, Clone)]
pub struct AnthropicClient {
    http: reqwest::Client,
    endpoint: Url,
    model: String,
    effort: String,
    max_tokens: u32,
}

impl AnthropicClient {
    /// # Errors
    ///
    /// When the key is not a valid header value or the HTTP client cannot be built.
    pub fn new(config: &AnthropicConfig) -> anyhow::Result<Self> {
        let mut key = HeaderValue::from_str(config.api_key.expose())?;
        // Hides the value from `Debug` output and from HTTP/2 header compression tables.
        key.set_sensitive(true);
        let mut headers = HeaderMap::new();
        headers.insert(API_KEY_HEADER, key);
        headers.insert(VERSION_HEADER, HeaderValue::from_static(API_VERSION));
        Ok(Self {
            http: reqwest::Client::builder()
                .default_headers(headers)
                .timeout(REQUEST_TIMEOUT)
                .build()?,
            endpoint: config.base_url.join(MESSAGES_PATH)?,
            model: config.model.clone(),
            effort: config.effort.clone(),
            max_tokens: config.max_tokens,
        })
    }

    /// Sends the conversation and returns the answer's text, which follows `schema`, with the
    /// tokens the call used.
    ///
    /// # Errors
    ///
    /// [`AnthropicError`] when the call fails, is refused, or is cut off.
    pub async fn complete(
        &self,
        system: &str,
        messages: &[Message],
        schema: &Value,
    ) -> Result<Completion, AnthropicError> {
        let body = json!({
            "model": self.model,
            "max_tokens": self.max_tokens,
            "system": system,
            "messages": messages,
            // The system prompt, templates and background repeat on every turn, so they are cached.
            "cache_control": {"type": CACHE_TYPE, "ttl": CACHE_TTL},
            "output_config": {
                "effort": self.effort,
                "format": {"type": "json_schema", "schema": schema},
            },
        });
        let started = Instant::now();
        let response = self
            .http
            .post(self.endpoint.clone())
            .json(&body)
            .send()
            .await
            .map_err(|error| log_transport_failure(error, started))?;
        let status = response.status();
        if !status.is_success() {
            // The error's `type` names the kind of failure; its message is left out, as it can
            // quote the request.
            let kind = response
                .json::<ErrorBody>()
                .await
                .ok()
                .map(|body| body.error.kind);
            tracing::warn!(
                status = status.as_u16(),
                error_type = kind.as_deref().unwrap_or("unknown"),
                elapsed_ms = elapsed_ms(started),
                "the Anthropic API refused the request"
            );
            return Err(AnthropicError::Status(status.as_u16()));
        }
        let answer: Response = response
            .json()
            .await
            .map_err(|error| log_transport_failure(error, started))?;
        tracing::info!(
            input_tokens = answer.usage.input_tokens,
            output_tokens = answer.usage.output_tokens,
            cache_write_tokens = answer.usage.cache_write_tokens,
            cache_read_tokens = answer.usage.cache_read_tokens,
            stop_reason = answer.stop_reason.as_deref().unwrap_or("none"),
            elapsed_ms = elapsed_ms(started),
            "assistant usage"
        );
        match answer.stop_reason.as_deref() {
            Some(STOP_REFUSAL) => return Err(AnthropicError::Refused),
            Some(STOP_MAX_TOKENS) => return Err(AnthropicError::TooLong),
            _ => {}
        }
        let text = answer
            .content
            .into_iter()
            .find(|block| block.kind == BLOCK_TEXT)
            .and_then(|block| block.text)
            .ok_or(AnthropicError::Malformed)?;
        Ok(Completion {
            text,
            usage: answer.usage,
        })
    }
}
