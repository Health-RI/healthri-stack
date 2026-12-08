//! Seeds `metadata-point-server` (and, once added, `federated-catalog-server`) with realistic development
//! data by driving their real HTTP APIs as an authenticated client — not by writing to Postgres
//! directly.
//!
//! # Why HTTP, not SQL
//!
//! Every write here goes through the same `ShaclValidator` and `rdf_index` triple-store-sync
//! logic the real API does, so nothing seeded here can be invalid data the server itself would
//! have rejected, and the triple store (SPARQL search) is always in sync afterwards with no
//! separate reindex step. A raw-SQL seeder would need to reimplement both by hand and would
//! silently drift as migrations change the schema (four have already changed
//! `metadata-point-server`'s `resources`/`metadata_schemas` tables). The cost is that this tool
//! needs the full stack already running: Postgres, Keycloak, and the target server(s).
//!
//! # Running
//!
//! ```text
//! docker compose up -d
//! pnpm nx serve metadata-point-server &
//! cp tools/seed-data/.env.example tools/seed-data/.env   # first time only
//! pnpm nx run seed-data:run
//! ```
//!
//! Safe to re-run: each fixture schema is skipped (along with the resources that come with it)
//! if a schema with the same label already exists — see [`metadata_point::seed`].
//!
//! # Adding federated-catalog-server seeding later
//!
//! [`metadata_point`] is the template to follow: a `seed(&Client, &Config) -> Result<()>`
//! function that authenticates once via [`keycloak_client::fetch_token`] and then creates
//! whatever fixtures it owns. A `catalog` module with the same shape, plus that module's own
//! `CATALOG_BASE_URL`/`CATALOG_CLIENT_ID` pair in [`config::Config`] and one more call from
//! `main` below, is the whole integration — `keycloak_client` is already generic over which
//! Keycloak client it authenticates as, and needs no changes. The natural first fixture for it
//! is an `metadata_point_sources` entry pointing `CATALOG_BASE_URL` at this same `METADATA_POINT_BASE_URL`, so
//! `federated-catalog-server`'s federation has something real to query — see `apps/federated-catalog-server/src/sources.rs`.

mod config;
mod metadata_point;
mod keycloak_client;

use anyhow::Context;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let config = config::Config::from_env().context("invalid seed-data configuration")?;
    let client = reqwest::Client::new();

    metadata_point::seed(&client, &config).await?;

    tracing::info!("Seeding complete.");
    Ok(())
}
