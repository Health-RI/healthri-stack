//! Everything environment-specific, read once at startup. Nothing has a fallback: a missing or
//! malformed value stops the server with a message naming it.

use std::{env, fmt};

use anyhow::{Context, bail};
use url::Url;

/// The values of `ANTHROPIC_EFFORT` the API accepts for the structured-output effort setting.
const EFFORTS: [&str; 3] = ["low", "medium", "high"];

/// A credential. It never prints: `Debug` hides it, so it cannot reach a log by accident.
#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    #[must_use]
    pub const fn new(value: String) -> Self {
        Self(value)
    }

    /// The credential itself, for the one place that sends it.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret([redacted])")
    }
}

#[derive(Debug, Clone)]
pub struct AnthropicConfig {
    pub base_url: Url,
    pub api_key: Secret,
    pub model: String,
    pub effort: String,
    pub max_tokens: u32,
}

#[derive(Debug, Clone)]
pub struct JiraConfig {
    pub base_url: Url,
    /// The service account the server authenticates as; tickets are still created *as* the
    /// Product Owner through the reporter field.
    pub user_email: String,
    pub api_token: Secret,
}

#[derive(Debug, Clone)]
pub struct Config {
    pub anthropic: AnthropicConfig,
    pub jira: JiraConfig,
}

fn required(name: &str) -> anyhow::Result<String> {
    let value = env::var(name).with_context(|| format!("{name} must be set"))?;
    if value.trim().is_empty() {
        bail!("{name} must not be empty");
    }
    Ok(value)
}

/// A base URL is an origin: the paths this server appends are joined onto it.
///
/// # Errors
///
/// When the text is not an http(s) URL without a path.
pub fn parse_base_url(name: &str, text: &str) -> anyhow::Result<Url> {
    let url = Url::parse(text).with_context(|| format!("{name} must be a URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        bail!("{name} must be an http or https URL");
    }
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        bail!("{name} must be an origin only, with no path, query or fragment");
    }
    Ok(url)
}

impl Config {
    /// # Errors
    ///
    /// When a variable is missing or malformed.
    pub fn from_env() -> anyhow::Result<Self> {
        let effort = required("ANTHROPIC_EFFORT")?;
        if !EFFORTS.contains(&effort.as_str()) {
            bail!("ANTHROPIC_EFFORT must be one of {EFFORTS:?}");
        }
        let max_tokens: u32 = required("ANTHROPIC_MAX_TOKENS")?
            .parse()
            .context("ANTHROPIC_MAX_TOKENS must be a whole number")?;
        if max_tokens == 0 {
            bail!("ANTHROPIC_MAX_TOKENS must be above zero");
        }
        Ok(Self {
            anthropic: AnthropicConfig {
                base_url: parse_base_url("ANTHROPIC_BASE_URL", &required("ANTHROPIC_BASE_URL")?)?,
                api_key: Secret::new(required("ANTHROPIC_API_KEY")?),
                model: required("ANTHROPIC_MODEL")?,
                effort,
                max_tokens,
            },
            jira: JiraConfig {
                base_url: parse_base_url("JIRA_BASE_URL", &required("JIRA_BASE_URL")?)?,
                user_email: required("JIRA_USER_EMAIL")?,
                api_token: Secret::new(required("JIRA_API_TOKEN")?),
            },
        })
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn a_secret_never_prints() {
        let secret = Secret::new("sk-very-secret".to_owned());
        assert!(!format!("{secret:?}").contains("sk-very-secret"));
        assert_eq!(secret.expose(), "sk-very-secret");
    }

    #[test]
    fn a_base_url_is_an_origin_only() {
        assert!(parse_base_url("X", "https://example.atlassian.net").is_ok());
        assert!(parse_base_url("X", "http://localhost:8095").is_ok());
        assert!(parse_base_url("X", "https://example.org/jira").is_err());
        assert!(parse_base_url("X", "https://example.org/?a=1").is_err());
        assert!(parse_base_url("X", "ftp://example.org").is_err());
        assert!(parse_base_url("X", "not a url").is_err());
    }
}
