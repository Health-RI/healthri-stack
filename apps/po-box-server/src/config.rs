//! Everything environment-specific, read once at startup. Nothing has a fallback: a missing or
//! malformed value stops the server with a message naming it.

use std::env;

use anthropic_client::AnthropicConfig;
use anyhow::{Context, bail};
use atlassian_oauth::{AtlassianConfig, Secret, parse_base_url, parse_callback_url, parse_scopes};
use url::Url;

#[derive(Debug, Clone)]
pub struct Config {
    /// The connection to Claude; its settings and how they are read are in `anthropic-client`.
    pub anthropic: AnthropicConfig,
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
        Ok(Self {
            anthropic: AnthropicConfig::from_env()?,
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
