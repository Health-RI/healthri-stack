//! Environment-driven configuration — see `.env.example`. No field has a hardcoded fallback:
//! every value must come from the environment, matching every `apps/*-server` (see AGENTS.md's
//! "No hardcoded strings or default fallback values" section).

use std::env;

use anyhow::Context;

#[derive(Debug)]
pub struct Config {
    pub keycloak_issuer_url: String,
    pub metadata_point_base_url: String,
    pub metadata_point_client_id: String,
    pub seed_username: String,
    pub seed_password: String,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            keycloak_issuer_url: env::var("KEYCLOAK_ISSUER_URL")
                .context("KEYCLOAK_ISSUER_URL must be set")?,
            metadata_point_base_url: env::var("METADATA_POINT_BASE_URL")
                .context("METADATA_POINT_BASE_URL must be set")?,
            metadata_point_client_id: env::var("METADATA_POINT_CLIENT_ID")
                .context("METADATA_POINT_CLIENT_ID must be set")?,
            seed_username: env::var("SEED_USERNAME").context("SEED_USERNAME must be set")?,
            seed_password: env::var("SEED_PASSWORD").context("SEED_PASSWORD must be set")?,
        })
    }
}
