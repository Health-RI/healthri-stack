//! How many model tokens a call, or the conversation behind a ticket, used.
//!
//! The counts are what the Anthropic Messages API reports for a call (`usage`). The server hands a
//! call's counts to the browser, which keeps the conversation, adds them up per draft and sends
//! the sum back when it creates the ticket, where the ticket log stores them. That makes them an
//! *approximation* the browser reports, good for "roughly what does a ticket cost" and not for
//! billing: nothing proves a browser's numbers, so the server only refuses implausible ones.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// The largest count of any one kind the server accepts in a create request.
///
/// A long conversation is some hundreds of thousands of tokens, so this only refuses nonsense, and
/// it keeps every count well inside what the ticket log's `bigint` columns hold.
pub const MAX_REPORTED_TOKENS: u64 = 1_000_000_000;

/// Token counts of one kind each, named as the Anthropic API names them where the API has a name.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct TokenUsage {
    /// Tokens read from the request, that were not read from the cache.
    #[serde(default)]
    pub input_tokens: u64,
    /// Tokens the model wrote, thinking included.
    #[serde(default)]
    pub output_tokens: u64,
    /// Input tokens written to the prompt cache.
    #[serde(default, rename = "cache_creation_input_tokens")]
    pub cache_write_tokens: u64,
    /// Input tokens read back from the prompt cache.
    #[serde(default, rename = "cache_read_input_tokens")]
    pub cache_read_tokens: u64,
}

impl TokenUsage {
    /// Whether every count is one the server accepts from a browser.
    #[must_use]
    pub const fn is_plausible(&self) -> bool {
        self.input_tokens <= MAX_REPORTED_TOKENS
            && self.output_tokens <= MAX_REPORTED_TOKENS
            && self.cache_write_tokens <= MAX_REPORTED_TOKENS
            && self.cache_read_tokens <= MAX_REPORTED_TOKENS
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn counts_are_read_and_written_under_the_names_the_anthropic_api_uses() {
        let usage: TokenUsage = serde_json::from_str(
            r#"{"input_tokens": 3, "output_tokens": 4,
                "cache_creation_input_tokens": 5, "cache_read_input_tokens": 6}"#,
        )
        .expect("valid");

        assert_eq!(
            usage,
            TokenUsage {
                input_tokens: 3,
                output_tokens: 4,
                cache_write_tokens: 5,
                cache_read_tokens: 6,
            }
        );
        let written = serde_json::to_value(usage).expect("serializes");
        assert_eq!(written["cache_creation_input_tokens"], 5);
        assert_eq!(written["cache_read_input_tokens"], 6);
    }

    #[test]
    fn a_count_the_api_left_out_is_zero() {
        let usage: TokenUsage = serde_json::from_str(r#"{"output_tokens": 9}"#).expect("valid");

        assert_eq!(usage.input_tokens, 0);
        assert_eq!(usage.output_tokens, 9);
    }

    #[test]
    fn a_count_above_the_limit_is_not_plausible() {
        let within = TokenUsage {
            input_tokens: MAX_REPORTED_TOKENS,
            ..TokenUsage::default()
        };
        let beyond = TokenUsage {
            cache_read_tokens: MAX_REPORTED_TOKENS + 1,
            ..TokenUsage::default()
        };

        assert!(within.is_plausible());
        assert!(!beyond.is_plausible());
    }
}
