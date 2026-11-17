//! The service's configuration, read once from the environment at startup.
//!
//! Every value is required: a missing or malformed one stops the service with an error naming
//! it, rather than falling back to a default (see CLAUDE.md's "no default fallback values").

use std::env;
use std::str::FromStr;
use std::time::Duration;

use anyhow::Context;
use url::Url;

/// Everything `main` needs to start the service.
#[derive(Debug, Clone)]
pub struct Config {
    pub database_url: Secret,
    /// Port of the `/health` endpoint.
    pub port: u16,
    /// The Piveau hub-repo API the datasets are read from.
    pub piveau_base_url: Url,
    /// The Piveau catalogues whose datasets go to the NCP.
    pub piveau_catalogue_ids: Vec<String>,
    /// The host the Dispatcher's `/national-dispatcher/...` paths hang off.
    pub dispatcher_base_url: Url,
    pub dispatcher_api_key: Secret,
    /// Timeout of every single request to CKAN or the Dispatcher.
    pub http_timeout: Duration,
    /// Time between the start of one sync run and the next.
    pub sync_interval: Duration,
    /// How long a submission may wait for its final report before it needs attention.
    pub sync_pending_timeout: Duration,
    /// More deletes than this in one run are held back as a probable listing problem.
    pub sync_max_deletes_per_run: usize,
}

/// A configuration value that must never end up in a log: `Debug` doesn't show it.
#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(..)")
    }
}

impl Config {
    /// Reads the configuration from the environment.
    ///
    /// # Errors
    ///
    /// Returns an error naming the first variable that is missing or can't be parsed.
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            database_url: Secret(required("DATABASE_URL")?),
            port: parsed("PORT")?,
            piveau_base_url: parsed("PIVEAU_BASE_URL")?,
            piveau_catalogue_ids: list("PIVEAU_CATALOGUE_IDS")?,
            dispatcher_base_url: parsed("DISPATCHER_BASE_URL")?,
            dispatcher_api_key: Secret(required("DISPATCHER_API_KEY")?),
            http_timeout: seconds("HTTP_TIMEOUT_SECS")?,
            sync_interval: seconds("SYNC_INTERVAL_SECS")?,
            sync_pending_timeout: seconds("SYNC_PENDING_TIMEOUT_SECS")?,
            sync_max_deletes_per_run: parsed("SYNC_MAX_DELETES_PER_RUN")?,
        })
    }
}

/// A required, non-empty variable's raw value.
pub(crate) fn required(name: &str) -> anyhow::Result<String> {
    let value = env::var(name).with_context(|| format!("{name} must be set"))?;
    anyhow::ensure!(!value.is_empty(), "{name} must not be empty");
    Ok(value)
}

/// A required variable, parsed into `T`.
pub(crate) fn parsed<T>(name: &str) -> anyhow::Result<T>
where
    T: FromStr,
    T::Err: std::error::Error + Send + Sync + 'static,
{
    required(name)?
        .parse()
        .with_context(|| format!("{name} must be a valid {}", std::any::type_name::<T>()))
}

/// Separates the items of a list-valued variable.
const LIST_SEPARATOR: char = ',';

/// A required, comma-separated list of non-empty items (surrounding spaces trimmed).
pub(crate) fn list(name: &str) -> anyhow::Result<Vec<String>> {
    parse_list(name, &required(name)?)
}

/// `value` as a comma-separated list of non-empty items; `name` is for the error message.
fn parse_list(name: &str, value: &str) -> anyhow::Result<Vec<String>> {
    let items: Vec<String> = value
        .split(LIST_SEPARATOR)
        .map(|item| item.trim().to_owned())
        .collect();
    anyhow::ensure!(
        items.iter().all(|item| !item.is_empty()),
        "{name} must be a comma-separated list without empty items"
    );
    Ok(items)
}

/// A required, non-zero number of seconds.
pub(crate) fn seconds(name: &str) -> anyhow::Result<Duration> {
    let secs: u64 = parsed(name)?;
    anyhow::ensure!(secs > 0, "{name} must be at least 1");
    Ok(Duration::from_secs(secs))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::{Secret, parse_list};

    #[test]
    fn a_secret_is_not_shown_by_debug() {
        let shown = format!("{:?}", Secret("api-key-value".to_owned()));
        assert!(!shown.contains("api-key-value"));
    }

    #[test]
    fn a_list_is_split_on_commas_and_trimmed() {
        assert_eq!(parse_list("X", "a, b ,c").unwrap(), ["a", "b", "c"]);
        assert_eq!(parse_list("X", "only").unwrap(), ["only"]);
    }

    #[test]
    fn a_list_with_an_empty_item_is_refused() {
        assert!(parse_list("X", "a,,b").is_err());
        assert!(parse_list("X", "a,").is_err());
    }
}
