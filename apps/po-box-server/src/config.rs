//! Everything environment-specific, read once at startup. Nothing has a fallback: a missing or
//! malformed value stops the server with a message naming it.

use std::{env, path::PathBuf, time::Duration};

use anyhow::{Context, bail};
use atlassian_oauth::{AtlassianConfig, Secret, parse_base_url, parse_callback_url, parse_scopes};
use url::Url;

/// The values of `ANTHROPIC_EFFORT` the API accepts for the structured-output effort setting.
const EFFORTS: [&str; 3] = ["low", "medium", "high"];

#[derive(Debug, Clone)]
pub struct AnthropicConfig {
    pub base_url: Url,
    pub api_key: Secret,
    pub model: String,
    pub effort: String,
    pub max_tokens: u32,
}

/// The two GitHub hosts the server reads a public repository from.
#[derive(Debug, Clone)]
pub struct GitHubConfig {
    /// `https://api.github.com`. Asked once per product per check interval, for the commit the
    /// default branch is at; GitHub allows 60 such calls an hour without signing in.
    pub api_base_url: Url,
    /// `https://codeload.github.com`. Serves a commit's source as one `.tar.gz`.
    pub archive_base_url: Url,
}

/// Where product background comes from, where it is kept, and how it is made.
#[derive(Debug, Clone)]
pub struct ContextConfig {
    pub github: GitHubConfig,
    /// The folder the built text and its commit are written to, two files per product. It has to
    /// be writable, and a volume if the text is to outlast the container.
    pub dir: PathBuf,
    /// How long a check of a repository counts: a chat that starts sooner than this after the last
    /// check does not ask GitHub again.
    pub check_interval: Duration,
    /// The Node binary that runs Repomix.
    pub node_bin: PathBuf,
    /// Repomix's script (`bin/repomix.cjs` in its package).
    pub repomix_entry: PathBuf,
}

#[derive(Debug, Clone)]
pub struct Config {
    pub anthropic: AnthropicConfig,
    pub context: ContextConfig,
    pub atlassian: AtlassianConfig,
    /// The address of the PO Box client, where the browser is sent back to after signing in. It is
    /// also the only origin the server's CORS allows.
    pub client_url: Url,
}

fn required(name: &str) -> anyhow::Result<String> {
    let value = env::var(name).with_context(|| format!("{name} must be set"))?;
    if value.trim().is_empty() {
        bail!("{name} must not be empty");
    }
    Ok(value)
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
        let check_secs: u64 = required("PRODUCT_CONTEXT_CHECK_SECS")?
            .parse()
            .context("PRODUCT_CONTEXT_CHECK_SECS must be a whole number of seconds")?;
        if check_secs == 0 {
            bail!("PRODUCT_CONTEXT_CHECK_SECS must be above zero");
        }
        Ok(Self {
            context: ContextConfig {
                github: GitHubConfig {
                    api_base_url: parse_base_url(
                        "GITHUB_API_BASE_URL",
                        &required("GITHUB_API_BASE_URL")?,
                    )?,
                    archive_base_url: parse_base_url(
                        "GITHUB_ARCHIVE_BASE_URL",
                        &required("GITHUB_ARCHIVE_BASE_URL")?,
                    )?,
                },
                dir: PathBuf::from(required("PRODUCT_CONTEXT_DIR")?),
                check_interval: Duration::from_secs(check_secs),
                node_bin: PathBuf::from(required("NODE_BIN")?),
                repomix_entry: PathBuf::from(required("REPOMIX_ENTRY")?),
            },
            anthropic: AnthropicConfig {
                base_url: parse_base_url("ANTHROPIC_BASE_URL", &required("ANTHROPIC_BASE_URL")?)?,
                api_key: Secret::new(required("ANTHROPIC_API_KEY")?),
                model: required("ANTHROPIC_MODEL")?,
                effort,
                max_tokens,
            },
            atlassian: AtlassianConfig {
                site_url: parse_base_url("JIRA_BASE_URL", &required("JIRA_BASE_URL")?)?,
                auth_base_url: parse_base_url(
                    "ATLASSIAN_AUTH_BASE_URL",
                    &required("ATLASSIAN_AUTH_BASE_URL")?,
                )?,
                api_base_url: parse_base_url(
                    "ATLASSIAN_API_BASE_URL",
                    &required("ATLASSIAN_API_BASE_URL")?,
                )?,
                client_id: required("ATLASSIAN_CLIENT_ID")?,
                client_secret: Secret::new(required("ATLASSIAN_CLIENT_SECRET")?),
                redirect_uri: parse_callback_url(
                    "ATLASSIAN_REDIRECT_URI",
                    &required("ATLASSIAN_REDIRECT_URI")?,
                )?,
                scopes: parse_scopes("ATLASSIAN_SCOPES", &required("ATLASSIAN_SCOPES")?)?,
            },
            client_url: parse_base_url("PO_BOX_CLIENT_URL", &required("PO_BOX_CLIENT_URL")?)?,
        })
    }
}
