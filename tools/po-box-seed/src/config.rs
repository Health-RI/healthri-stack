//! Environment-driven configuration — see `.env.example`. Nothing has a fallback: a missing value is
//! an error that says which one, as for every server in the repo.

use std::{env, fmt, path::PathBuf};

use anyhow::{Context, bail};
use url::Url;

/// The value of the `pob_session` cookie of someone who may edit the products. It is a credential:
/// it is never printed, not even by `{:?}`.
#[derive(Clone)]
pub struct SessionCookie(String);

impl SessionCookie {
    #[must_use]
    pub const fn new(value: String) -> Self {
        Self(value)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SessionCookie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SessionCookie(<redacted>)")
    }
}

#[derive(Debug)]
pub struct Config {
    /// The PO Box server to fill.
    pub server: Url,
    /// The products document to add from.
    pub products_file: PathBuf,
    /// A session to use instead of signing in through the Atlassian stand-in.
    pub session_cookie: Option<SessionCookie>,
}

impl Config {
    /// # Errors
    ///
    /// When a required variable is missing or empty, or `PO_BOX_URL` is not an http(s) address.
    pub fn from_env() -> anyhow::Result<Self> {
        let server = required("PO_BOX_URL")?;
        let server = Url::parse(&server).context("PO_BOX_URL must be a URL")?;
        if !matches!(server.scheme(), "http" | "https") {
            bail!("PO_BOX_URL must be an http or https address");
        }
        Ok(Self {
            server,
            products_file: PathBuf::from(required("PRODUCTS_FILE")?),
            session_cookie: optional("PO_BOX_SESSION_COOKIE")?.map(SessionCookie::new),
        })
    }
}

fn required(name: &str) -> anyhow::Result<String> {
    optional(name)?.with_context(|| format!("{name} must be set"))
}

/// A variable that may be left out: no variable, or an empty one, is none.
fn optional(name: &str) -> anyhow::Result<Option<String>> {
    match env::var(name) {
        Err(env::VarError::NotPresent) => Ok(None),
        Err(error) => Err(error).with_context(|| format!("{name} must be valid text")),
        Ok(value) if value.trim().is_empty() => Ok(None),
        Ok(value) => Ok(Some(value)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_cookie_is_never_printed() {
        let cookie = SessionCookie::new("a-secret-session-id".to_owned());

        assert!(!format!("{cookie:?}").contains("a-secret"));
    }
}
