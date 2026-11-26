//! Everything environment-specific the connection needs, read once at startup. Nothing has a
//! fallback: a missing or malformed value stops the server with a message naming it.
//!
//! How the server proves who it is to Anthropic is a choice the deployer makes with
//! `ANTHROPIC_AUTH_MODE`, and there is no default, so it is never guessed:
//!
//! - `api_key`: a Console API key (`ANTHROPIC_API_KEY`), a long-lived secret. For local
//!   development against the mock, and as the way back if federation misbehaves.
//! - `federation`: workload identity federation. The server asks its Azure managed identity for a
//!   short-lived Entra token and exchanges it with Anthropic for a short-lived access token, so no
//!   Anthropic secret is stored anywhere.
//!
//! Only the chosen mode's variables are read: in `federation` mode a leftover `ANTHROPIC_API_KEY`
//! is ignored, so the key can stay in place until federation is proven.

use std::env;

use anyhow::{Context, bail};
use url::Url;

use crate::secret::Secret;

/// The values of `ANTHROPIC_EFFORT` the API accepts for the structured-output effort setting.
const EFFORTS: [&str; 3] = ["low", "medium", "high"];

const AUTH_MODE_API_KEY: &str = "api_key";
const AUTH_MODE_FEDERATION: &str = "federation";
/// What the Console's identifiers start with. Anthropic answers a wrong one with an opaque `401`,
/// so a mix-up is caught here, at startup, where it can be named.
const FEDERATION_RULE_PREFIX: &str = "fdrl_";
const WORKSPACE_PREFIX: &str = "wrkspc_";

#[derive(Debug, Clone)]
pub struct AnthropicConfig {
    /// Where the API is (`https://api.anthropic.com`), an origin only.
    pub base_url: Url,
    pub credentials: CredentialsConfig,
    pub model: String,
    pub effort: String,
    pub max_tokens: u32,
}

/// How the server authenticates to Anthropic.
#[derive(Debug, Clone)]
pub enum CredentialsConfig {
    ApiKey(Secret),
    Federation(Box<FederationConfig>),
}

/// What the token exchange needs: which rule to use, and where the identity token comes from.
#[derive(Debug, Clone)]
pub struct FederationConfig {
    /// The federation rule (`fdrl_…`) that trusts this workload's identity.
    pub rule_id: String,
    /// The Anthropic organization's id (a UUID).
    pub organization_id: String,
    /// The workspace (`wrkspc_…`) the access token is for, which is where the spend limit lives.
    pub workspace_id: String,
    pub identity: IdentityConfig,
}

/// The Azure managed identity the Entra token is requested from. On Azure Container Apps the
/// platform provides the endpoint and the header value itself, as `IDENTITY_ENDPOINT` and
/// `IDENTITY_HEADER`.
#[derive(Debug, Clone)]
pub struct IdentityConfig {
    pub endpoint: Url,
    /// Proves to the endpoint that the caller is this container; sent as `X-IDENTITY-HEADER`.
    pub header: Secret,
    /// The Entra app registration's identifier URI (`api://<app id>`) the token is issued for, and
    /// which the federation rule matches against the token's `aud` claim.
    pub audience: String,
    /// Which identity to use when more than one user-assigned identity is attached. Absent means
    /// the platform's only identity.
    pub client_id: Option<String>,
}

/// An origin: the paths this crate appends are joined onto it.
fn parse_origin(name: &str, text: &str) -> anyhow::Result<Url> {
    let url = Url::parse(text).with_context(|| format!("{name} must be a URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        bail!("{name} must be an http or https URL");
    }
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        bail!("{name} must be an origin only, with no path, query or fragment");
    }
    Ok(url)
}

fn parse_http_url(name: &str, text: &str) -> anyhow::Result<Url> {
    let url = Url::parse(text).with_context(|| format!("{name} must be a URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        bail!("{name} must be an http or https URL");
    }
    Ok(url)
}

fn with_prefix(name: &str, value: String, prefix: &str) -> anyhow::Result<String> {
    if !value.starts_with(prefix) {
        bail!("{name} must start with {prefix}");
    }
    Ok(value)
}

impl AnthropicConfig {
    /// Reads the process environment.
    ///
    /// # Errors
    ///
    /// When a variable is missing or malformed.
    pub fn from_env() -> anyhow::Result<Self> {
        Self::from_lookup(|name| env::var(name).ok())
    }

    /// Reads the settings through `lookup`, which stands in for the environment so tests need not
    /// change the process's.
    ///
    /// # Errors
    ///
    /// When a variable is missing or malformed.
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> anyhow::Result<Self> {
        let required = |name: &str| -> anyhow::Result<String> {
            let value = lookup(name).with_context(|| format!("{name} must be set"))?;
            if value.trim().is_empty() {
                bail!("{name} must not be empty");
            }
            Ok(value)
        };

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

        let credentials = match required("ANTHROPIC_AUTH_MODE")?.as_str() {
            AUTH_MODE_API_KEY => {
                CredentialsConfig::ApiKey(Secret::new(required("ANTHROPIC_API_KEY")?))
            }
            AUTH_MODE_FEDERATION => CredentialsConfig::Federation(Box::new(FederationConfig {
                rule_id: with_prefix(
                    "ANTHROPIC_FEDERATION_RULE_ID",
                    required("ANTHROPIC_FEDERATION_RULE_ID")?,
                    FEDERATION_RULE_PREFIX,
                )?,
                organization_id: required("ANTHROPIC_ORGANIZATION_ID")?,
                workspace_id: with_prefix(
                    "ANTHROPIC_WORKSPACE_ID",
                    required("ANTHROPIC_WORKSPACE_ID")?,
                    WORKSPACE_PREFIX,
                )?,
                identity: IdentityConfig {
                    endpoint: parse_http_url("IDENTITY_ENDPOINT", &required("IDENTITY_ENDPOINT")?)?,
                    header: Secret::new(required("IDENTITY_HEADER")?),
                    audience: required("ANTHROPIC_IDENTITY_AUDIENCE")?,
                    client_id: lookup("ANTHROPIC_IDENTITY_CLIENT_ID")
                        .filter(|value| !value.trim().is_empty()),
                },
            })),
            _ => bail!("ANTHROPIC_AUTH_MODE must be {AUTH_MODE_API_KEY} or {AUTH_MODE_FEDERATION}"),
        };

        Ok(Self {
            base_url: parse_origin("ANTHROPIC_BASE_URL", &required("ANTHROPIC_BASE_URL")?)?,
            credentials,
            model: required("ANTHROPIC_MODEL")?,
            effort,
            max_tokens,
        })
    }
}

#[cfg(test)]
// A failed `expect` in a test is the test failing, which is the point.
#[allow(clippy::expect_used, clippy::unwrap_used, clippy::panic)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn base() -> HashMap<&'static str, &'static str> {
        HashMap::from([
            ("ANTHROPIC_BASE_URL", "https://api.anthropic.com"),
            ("ANTHROPIC_MODEL", "claude-sonnet-5-5"),
            ("ANTHROPIC_EFFORT", "medium"),
            ("ANTHROPIC_MAX_TOKENS", "8000"),
        ])
    }

    fn api_key() -> HashMap<&'static str, &'static str> {
        let mut vars = base();
        vars.insert("ANTHROPIC_AUTH_MODE", "api_key");
        vars.insert("ANTHROPIC_API_KEY", "sk-ant-api-test");
        vars
    }

    fn federation() -> HashMap<&'static str, &'static str> {
        let mut vars = base();
        vars.insert("ANTHROPIC_AUTH_MODE", "federation");
        vars.insert("ANTHROPIC_FEDERATION_RULE_ID", "fdrl_abc");
        vars.insert(
            "ANTHROPIC_ORGANIZATION_ID",
            "00000000-0000-0000-0000-000000000000",
        );
        vars.insert("ANTHROPIC_WORKSPACE_ID", "wrkspc_abc");
        vars.insert("ANTHROPIC_IDENTITY_AUDIENCE", "api://app-id");
        vars.insert("IDENTITY_ENDPOINT", "http://localhost:42356/msi/token");
        vars.insert("IDENTITY_HEADER", "platform-secret");
        vars
    }

    fn parse(vars: &HashMap<&str, &str>) -> anyhow::Result<AnthropicConfig> {
        AnthropicConfig::from_lookup(|name| vars.get(name).map(|value| (*value).to_owned()))
    }

    fn error_of(vars: &HashMap<&str, &str>) -> String {
        format!("{:#}", parse(vars).expect_err("must be rejected"))
    }

    #[test]
    fn api_key_mode_reads_the_key() {
        let config = parse(&api_key()).expect("valid");
        assert!(
            matches!(config.credentials, CredentialsConfig::ApiKey(key) if key.expose() == "sk-ant-api-test")
        );
    }

    #[test]
    fn federation_mode_reads_the_rule_and_the_identity() {
        let config = parse(&federation()).expect("valid");
        let CredentialsConfig::Federation(federation) = config.credentials else {
            panic!("expected federation");
        };
        assert_eq!(federation.rule_id, "fdrl_abc");
        assert_eq!(federation.identity.audience, "api://app-id");
        assert_eq!(federation.identity.client_id, None);
    }

    #[test]
    fn federation_mode_ignores_a_leftover_api_key() {
        let mut vars = federation();
        vars.insert("ANTHROPIC_API_KEY", "sk-ant-api-test");
        assert!(matches!(
            parse(&vars).expect("valid").credentials,
            CredentialsConfig::Federation(_)
        ));
    }

    #[test]
    fn the_auth_mode_has_no_default() {
        assert!(error_of(&base()).contains("ANTHROPIC_AUTH_MODE must be set"));
        let mut vars = base();
        vars.insert("ANTHROPIC_AUTH_MODE", "magic");
        assert!(error_of(&vars).contains("must be api_key or federation"));
    }

    #[test]
    fn each_mode_names_what_is_missing() {
        let mut vars = api_key();
        vars.remove("ANTHROPIC_API_KEY");
        assert!(error_of(&vars).contains("ANTHROPIC_API_KEY must be set"));
        for missing in [
            "ANTHROPIC_FEDERATION_RULE_ID",
            "ANTHROPIC_ORGANIZATION_ID",
            "ANTHROPIC_WORKSPACE_ID",
            "ANTHROPIC_IDENTITY_AUDIENCE",
            "IDENTITY_ENDPOINT",
            "IDENTITY_HEADER",
        ] {
            let mut vars = federation();
            vars.remove(missing);
            assert!(error_of(&vars).contains(missing), "{missing}");
        }
    }

    #[test]
    fn identifiers_of_the_wrong_kind_are_caught_at_startup() {
        let mut vars = federation();
        vars.insert("ANTHROPIC_FEDERATION_RULE_ID", "wrkspc_abc");
        assert!(error_of(&vars).contains("must start with fdrl_"));
        let mut vars = federation();
        vars.insert("ANTHROPIC_WORKSPACE_ID", "fdrl_abc");
        assert!(error_of(&vars).contains("must start with wrkspc_"));
    }

    #[test]
    fn a_blank_identity_client_id_means_the_only_identity() {
        let mut vars = federation();
        vars.insert("ANTHROPIC_IDENTITY_CLIENT_ID", "  ");
        let CredentialsConfig::Federation(federation) = parse(&vars).expect("valid").credentials
        else {
            panic!("expected federation");
        };
        assert_eq!(federation.identity.client_id, None);
        vars.insert("ANTHROPIC_IDENTITY_CLIENT_ID", "client-1");
        let CredentialsConfig::Federation(federation) = parse(&vars).expect("valid").credentials
        else {
            panic!("expected federation");
        };
        assert_eq!(federation.identity.client_id.as_deref(), Some("client-1"));
    }

    #[test]
    fn the_shared_settings_are_checked() {
        let mut vars = api_key();
        vars.insert("ANTHROPIC_EFFORT", "extreme");
        assert!(error_of(&vars).contains("ANTHROPIC_EFFORT"));
        let mut vars = api_key();
        vars.insert("ANTHROPIC_MAX_TOKENS", "0");
        assert!(error_of(&vars).contains("above zero"));
        let mut vars = api_key();
        vars.insert("ANTHROPIC_MAX_TOKENS", "many");
        assert!(error_of(&vars).contains("whole number"));
        let mut vars = api_key();
        vars.insert("ANTHROPIC_BASE_URL", "https://api.anthropic.com/v1");
        assert!(error_of(&vars).contains("origin only"));
    }

    #[test]
    fn the_config_never_prints_its_secrets() {
        let printed = format!("{:?}", parse(&federation()).expect("valid"));
        assert!(!printed.contains("platform-secret"));
        let printed = format!("{:?}", parse(&api_key()).expect("valid"));
        assert!(!printed.contains("sk-ant-api-test"));
    }
}
