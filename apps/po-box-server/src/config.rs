//! Everything environment-specific, read once at startup. Nothing has a fallback: a missing or
//! malformed value stops the server with a message naming it.

use std::{env, path::PathBuf, time::Duration};

use anyhow::{Context, bail};
use atlassian_oauth::{AtlassianConfig, Secret, parse_base_url, parse_callback_url, parse_scopes};
use url::Url;

use crate::products::AllowedOwners;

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
    /// The folder the built text and the record of what it was built from are written to, two files per
    /// product. It has to
    /// be writable, and a volume if the text is to outlast the container.
    pub dir: PathBuf,
    /// How long a check of a repository counts: a chat that starts sooner than this after the last
    /// check does not ask GitHub again. (A failed check or build is left alone for 5 minutes or
    /// more instead; see `context`.)
    pub check_interval: Duration,
    /// The Node binary that runs Repomix.
    pub node_bin: PathBuf,
    /// Repomix's script (`bin/repomix.cjs` in its package).
    pub repomix_entry: PathBuf,
}

/// Who may change the products and projects, and which GitHub organisations they may name.
#[derive(Debug, Clone)]
pub struct ProductEditingConfig {
    /// The Atlassian account ids that are given the editor role whenever the server starts and
    /// nobody holds it: the first time, and again if every holder is removed later. Empty when none
    /// are named. While somebody holds the role, who may edit is in the database and this changes
    /// nothing.
    pub initial_editors: Vec<String>,
    /// The only GitHub owners a repository may belong to.
    pub github_owners: AllowedOwners,
}

#[derive(Debug, Clone)]
pub struct Config {
    pub product_editing: ProductEditingConfig,
    pub anthropic: AnthropicConfig,
    pub context: ContextConfig,
    pub atlassian: AtlassianConfig,
    /// The address of the PO Box client, where the browser is sent back to after signing in. It is
    /// also the only origin the server's CORS allows.
    pub client_url: Url,
    /// The id of the Jira custom field that holds story points (`customfield_10016`). It differs
    /// per Jira site, so it is configuration.
    pub story_points_field: String,
}

/// Where the products and projects are kept and where they start from. Read apart from
/// [`Config`]: only start-up uses it, and the rest of the server never needs the database's
/// password.
#[derive(Debug, Clone)]
pub struct CatalogConfig {
    /// The Postgres database the products and projects are kept in. It carries a password, so it
    /// is a [`Secret`].
    pub database_url: Secret,
    /// The products file the database is filled from when it holds nothing yet; never read after.
    pub seed_file: PathBuf,
}

impl CatalogConfig {
    /// # Errors
    ///
    /// When a variable is missing or empty.
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            database_url: Secret::new(required("DATABASE_URL")?),
            seed_file: PathBuf::from(required("PRODUCTS_SEED_FILE")?),
        })
    }
}

/// The prefix of every Jira custom field id.
const CUSTOM_FIELD_PREFIX: &str = "customfield_";

/// A Jira custom field id: `customfield_` and the digits of its number.
fn parse_custom_field(name: &str, value: &str) -> anyhow::Result<String> {
    let value = value.trim();
    let number = value.strip_prefix(CUSTOM_FIELD_PREFIX).unwrap_or_default();
    if number.is_empty() || !number.chars().all(|c| c.is_ascii_digit()) {
        bail!("{name} must be a Jira custom field id such as {CUSTOM_FIELD_PREFIX}10016");
    }
    Ok(value.to_owned())
}

/// A comma-separated list, with no empty item (so at least one item, since the text is not empty).
fn parse_list(name: &str, value: &str) -> anyhow::Result<Vec<String>> {
    let items: Vec<String> = value
        .split(',')
        .map(|item| item.trim().to_owned())
        .collect();
    if items.iter().any(String::is_empty) {
        bail!("{name} must be a comma-separated list with no empty item");
    }
    Ok(items)
}

fn required_list(name: &str) -> anyhow::Result<Vec<String>> {
    parse_list(name, &required(name)?)
}

/// A list that may be left out: no variable, or an empty one, is no items. Anything else is held
/// to the rules of [`parse_list`].
fn optional_list(name: &str) -> anyhow::Result<Vec<String>> {
    match env::var(name) {
        Err(env::VarError::NotPresent) => Ok(Vec::new()),
        Err(error) => Err(error).with_context(|| format!("{name} must be valid text")),
        Ok(value) if value.trim().is_empty() => Ok(Vec::new()),
        Ok(value) => parse_list(name, &value),
    }
}

fn required(name: &str) -> anyhow::Result<String> {
    let value = env::var(name).with_context(|| format!("{name} must be set"))?;
    if value.trim().is_empty() {
        bail!("{name} must not be empty");
    }
    Ok(value)
}

/// A required variable holding an origin (scheme, host and port, no path).
fn required_url(name: &str) -> anyhow::Result<Url> {
    parse_base_url(name, &required(name)?)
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
            product_editing: ProductEditingConfig {
                initial_editors: optional_list("INITIAL_PRODUCT_EDITORS")?,
                github_owners: AllowedOwners::new(required_list("ALLOWED_GITHUB_ORGS")?)
                    .map_err(|reason| anyhow::anyhow!("ALLOWED_GITHUB_ORGS: {reason}"))?,
            },
            context: ContextConfig {
                github: GitHubConfig {
                    api_base_url: required_url("GITHUB_API_BASE_URL")?,
                    archive_base_url: required_url("GITHUB_ARCHIVE_BASE_URL")?,
                },
                dir: PathBuf::from(required("PRODUCT_CONTEXT_DIR")?),
                check_interval: Duration::from_secs(check_secs),
                node_bin: PathBuf::from(required("NODE_BIN")?),
                repomix_entry: PathBuf::from(required("REPOMIX_ENTRY")?),
            },
            anthropic: AnthropicConfig {
                base_url: required_url("ANTHROPIC_BASE_URL")?,
                api_key: Secret::new(required("ANTHROPIC_API_KEY")?),
                model: required("ANTHROPIC_MODEL")?,
                effort,
                max_tokens,
            },
            atlassian: AtlassianConfig {
                site_url: required_url("JIRA_BASE_URL")?,
                auth_base_url: required_url("ATLASSIAN_AUTH_BASE_URL")?,
                api_base_url: required_url("ATLASSIAN_API_BASE_URL")?,
                client_id: required("ATLASSIAN_CLIENT_ID")?,
                client_secret: Secret::new(required("ATLASSIAN_CLIENT_SECRET")?),
                redirect_uri: parse_callback_url(
                    "ATLASSIAN_REDIRECT_URI",
                    &required("ATLASSIAN_REDIRECT_URI")?,
                )?,
                scopes: parse_scopes("ATLASSIAN_SCOPES", &required("ATLASSIAN_SCOPES")?)?,
            },
            client_url: required_url("PO_BOX_CLIENT_URL")?,
            story_points_field: parse_custom_field(
                "JIRA_STORY_POINTS_FIELD",
                &required("JIRA_STORY_POINTS_FIELD")?,
            )?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_custom_field, parse_list};

    #[test]
    fn a_list_is_split_on_commas_and_each_item_trimmed() {
        assert_eq!(
            parse_list("X", " 712020:a , 712020:b ").unwrap_or_default(),
            ["712020:a", "712020:b"]
        );
    }

    #[test]
    fn a_list_with_an_empty_item_is_refused_naming_the_variable() {
        for bad in ["", " ", "a,", ",a", "a,,b"] {
            let message = parse_list("INITIAL_PRODUCT_EDITORS", bad)
                .err()
                .map(|e| e.to_string())
                .unwrap_or_default();
            assert!(
                message.contains("INITIAL_PRODUCT_EDITORS"),
                "{bad:?}: {message}"
            );
        }
    }

    #[test]
    fn a_jira_custom_field_id_is_accepted_and_trimmed() {
        assert_eq!(
            parse_custom_field("X", " customfield_10016 ").unwrap_or_default(),
            "customfield_10016"
        );
    }

    #[test]
    fn anything_else_is_refused_naming_the_variable() {
        for bad in [
            "",
            "10016",
            "customfield_",
            "customfield_10a",
            "story_points",
        ] {
            let message = parse_custom_field("JIRA_STORY_POINTS_FIELD", bad)
                .err()
                .map(|error| error.to_string())
                .unwrap_or_default();
            assert!(
                message.contains("JIRA_STORY_POINTS_FIELD"),
                "{bad:?}: {message}"
            );
        }
    }
}
