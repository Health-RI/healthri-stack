use std::{env, net::SocketAddr, time::Duration};

use anyhow::Context;
use axum::middleware;
use federated_catalog_server::federation::{FederationEngine, FederationLimits};
use federated_catalog_server::{AppState, health_router, protected_router, public_router};
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware};
use moka::future::Cache;
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let database_url = env::var("DATABASE_URL").context("DATABASE_URL must be set")?;
    let db = PgPoolOptions::new()
        .max_connections(10)
        .connect(&database_url)
        .await?;
    sqlx::migrate!("./migrations").run(&db).await?;

    let public_base_url = env::var("PUBLIC_BASE_URL").context("PUBLIC_BASE_URL must be set")?;
    let federation_max_hops: u32 = env::var("FEDERATION_MAX_HOPS")
        .context("FEDERATION_MAX_HOPS must be set")?
        .parse()
        .context("FEDERATION_MAX_HOPS must be a valid u32")?;
    let request_timeout_secs: u64 = env::var("FEDERATION_REQUEST_TIMEOUT_SECS")
        .context("FEDERATION_REQUEST_TIMEOUT_SECS must be set")?
        .parse()
        .context("FEDERATION_REQUEST_TIMEOUT_SECS must be a valid u64")?;
    let max_concurrency: usize = env::var("FEDERATION_MAX_CONCURRENCY")
        .context("FEDERATION_MAX_CONCURRENCY must be set")?
        .parse()
        .context("FEDERATION_MAX_CONCURRENCY must be a valid usize")?;
    anyhow::ensure!(
        max_concurrency > 0,
        "FEDERATION_MAX_CONCURRENCY must be at least 1"
    );
    let max_response_bytes: usize = env::var("FEDERATION_MAX_RESPONSE_BYTES")
        .context("FEDERATION_MAX_RESPONSE_BYTES must be set")?
        .parse()
        .context("FEDERATION_MAX_RESPONSE_BYTES must be a valid usize")?;
    let federation_max_results_per_source: u32 = env::var("FEDERATION_MAX_RESULTS_PER_SOURCE")
        .context("FEDERATION_MAX_RESULTS_PER_SOURCE must be set")?
        .parse()
        .context("FEDERATION_MAX_RESULTS_PER_SOURCE must be a valid u32")?;
    let cache_ttl_secs: u64 = env::var("DCAT_CACHE_TTL_SECS")
        .context("DCAT_CACHE_TTL_SECS must be set")?
        .parse()
        .context("DCAT_CACHE_TTL_SECS must be a valid u64")?;

    let federation = FederationEngine::new(
        FederationLimits {
            request_timeout: Duration::from_secs(request_timeout_secs),
            max_concurrency,
            max_response_bytes,
        },
        Duration::from_secs(cache_ttl_secs),
    )
    .context("failed to build federation engine")?;
    let catalog_cache = Cache::builder()
        .time_to_live(Duration::from_secs(cache_ttl_secs))
        .build();
    let schemas_cache = Cache::builder()
        .time_to_live(Duration::from_secs(cache_ttl_secs))
        .build();

    let keycloak = KeycloakAuth::new(KeycloakConfig {
        issuer_url: env::var("KEYCLOAK_ISSUER_URL").context("KEYCLOAK_ISSUER_URL must be set")?,
        audience: env::var("KEYCLOAK_AUDIENCE").ok(),
        jwks_cache_ttl: Duration::from_secs(300),
    });

    let state = AppState {
        db,
        federation: std::sync::Arc::new(federation),
        catalog_cache,
        schemas_cache,
        public_base_url,
        federation_max_hops,
        federation_max_results_per_source,
    };

    // The auth layer is applied to the protected routes alone, before the public ones are merged in.
    let api = protected_router()
        .route_layer(middleware::from_fn_with_state(keycloak, auth_middleware))
        .merge(public_router());

    let (router, _openapi) = health_router()
        .nest("/api", api)
        .with_state(state)
        .split_for_parts();

    let app = router
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive());

    let port: u16 = env::var("PORT")
        .context("PORT must be set")?
        .parse()
        .context("PORT must be a valid u16")?;
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(%addr, "federated-catalog-server listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
