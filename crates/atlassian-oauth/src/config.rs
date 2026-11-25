//! The registered Atlassian app's settings, how they are parsed, and the type credentials travel in.

use std::fmt;

use anyhow::{Context, bail};
use url::Url;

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

/// The OAuth 2.0 (3LO) app registered at developer.atlassian.com, and the site it is used on.
/// Each person signs in to it themselves; there is no shared Jira account.
#[derive(Debug, Clone)]
pub struct AtlassianConfig {
    /// The Jira site's own address (`https://health-ri.atlassian.net`). Only the site at this
    /// address is used, even if the person has others.
    pub site_url: Url,
    /// Where people sign in (`https://auth.atlassian.com`).
    pub auth_base_url: Url,
    /// Where the APIs are called with the person's token (`https://api.atlassian.com`).
    pub api_base_url: Url,
    pub client_id: String,
    pub client_secret: Secret,
    /// This server's callback, exactly as registered with the app.
    pub redirect_uri: Url,
    /// The scopes asked for, space separated. They must be ones the registered app has been given:
    /// Jira data (`read:jira-work write:jira-work`), the person's name (`read:jira-user`) and,
    /// for a sign-in that outlasts the access token's hour, `offline_access`.
    pub scopes: String,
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

/// A callback address: an http(s) URL with a path, no query and no fragment.
///
/// # Errors
///
/// When the text is not such a URL.
pub fn parse_callback_url(name: &str, text: &str) -> anyhow::Result<Url> {
    let url = Url::parse(text).with_context(|| format!("{name} must be a URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        bail!("{name} must be an http or https URL");
    }
    if url.query().is_some() || url.fragment().is_some() {
        bail!("{name} must have no query or fragment");
    }
    Ok(url)
}

/// Scopes as `ATLASSIAN_SCOPES` gives them: space separated, each a plain token.
///
/// # Errors
///
/// When there are none, or one has characters a scope never has.
pub fn parse_scopes(name: &str, text: &str) -> anyhow::Result<String> {
    let scopes: Vec<&str> = text.split_whitespace().collect();
    if scopes.is_empty() {
        bail!("{name} must list at least one scope");
    }
    if scopes.iter().any(|scope| {
        !scope
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ":-_.".contains(c))
    }) {
        bail!("{name} may only hold scope names separated by spaces");
    }
    Ok(scopes.join(" "))
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn scopes_are_a_space_separated_list_of_plain_names() {
        assert_eq!(
            parse_scopes("X", "  read:jira-work   write:jira-work ").expect("valid"),
            "read:jira-work write:jira-work"
        );
        assert!(parse_scopes("X", "  ").is_err());
        assert!(parse_scopes("X", "read:jira-work&admin=true").is_err());
    }

    #[test]
    fn a_secret_never_prints() {
        let secret = Secret::new("sk-very-secret".to_owned());
        assert!(!format!("{secret:?}").contains("sk-very-secret"));
        assert_eq!(secret.expose(), "sk-very-secret");
    }

    #[test]
    fn a_callback_url_is_a_full_url_without_query_or_fragment() {
        assert!(parse_callback_url("X", "http://localhost:8094/oauth/atlassian/callback").is_ok());
        assert!(parse_callback_url("X", "https://x.example/cb?a=1").is_err());
        assert!(parse_callback_url("X", "https://x.example/cb#f").is_err());
        assert!(parse_callback_url("X", "ftp://x.example/cb").is_err());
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
