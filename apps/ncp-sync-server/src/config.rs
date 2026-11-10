//! The service's configuration, read once from the environment at startup.
//!
//! Every value is required: a missing or malformed one stops the service with an error naming
//! it, rather than falling back to a default (see CLAUDE.md's "no default fallback values").

use std::env;
use std::str::FromStr;
use std::time::Duration;

use anyhow::Context;

/// Everything `main` needs to start the service.
#[derive(Debug, Clone)]
pub struct Config {
    pub database_url: String,
    /// Port of the `/health` endpoint.
    pub port: u16,
    /// Time between the start of one sync run and the next.
    pub sync_interval: Duration,
}

impl Config {
    /// Reads the configuration from the environment.
    ///
    /// # Errors
    ///
    /// Returns an error naming the first variable that is missing or can't be parsed.
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            port: parsed("PORT")?,
            sync_interval: seconds("SYNC_INTERVAL_SECS")?,
        })
    }
}

/// A required variable's raw value.
pub(crate) fn required(name: &str) -> anyhow::Result<String> {
    env::var(name).with_context(|| format!("{name} must be set"))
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

/// A required, non-zero number of seconds.
pub(crate) fn seconds(name: &str) -> anyhow::Result<Duration> {
    let secs: u64 = parsed(name)?;
    anyhow::ensure!(secs > 0, "{name} must be at least 1");
    Ok(Duration::from_secs(secs))
}
