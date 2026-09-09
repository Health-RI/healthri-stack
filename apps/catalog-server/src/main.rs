mod catalog;
mod error;
mod federation;
mod sources;

use std::{env, net::SocketAddr, time::Duration};

use anyhow::Context;
use auth_core::Principal;
use axum::{Router, extract::State, middleware, response::Json, routing::get};
use federation::FederationEngine;
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware};
use moka::future::Cache;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Debug, Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub federation: std::sync::Arc<FederationEngine>,
    pub catalog_cache: Cache<catalog::CatalogCacheKey, String>,
    /// This instance's own externally-reachable base URL: the fixed catalog IRI embedded in
    /// every federated query, and this node's own identity when detecting federation cycles.
    pub public_base_url: String,
    pub federation_max_hops: u32,
}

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
    let cache_ttl_secs: u64 = env::var("DCAT_CACHE_TTL_SECS")
        .context("DCAT_CACHE_TTL_SECS must be set")?
        .parse()
        .context("DCAT_CACHE_TTL_SECS must be a valid u64")?;

    let federation = FederationEngine::new(
        Duration::from_secs(request_timeout_secs),
        Duration::from_secs(cache_ttl_secs),
    )
    .context("failed to build federation engine")?;
    let catalog_cache = Cache::builder()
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
        public_base_url,
        federation_max_hops,
    };

    let protected = Router::new()
        .route("/me", get(me))
        .route("/sources", get(sources::list).post(sources::create))
        .route(
            "/sources/{id}",
            axum::routing::put(sources::update).delete(sources::delete),
        )
        .route("/catalog", get(catalog::get_catalog))
        .route("/search", get(catalog::search))
        .route(
            "/search/sparql",
            get(federation::query_get).post(federation::query_post),
        )
        .route_layer(middleware::from_fn_with_state(
            keycloak.clone(),
            auth_middleware,
        ))
        .with_state(state.clone());

    let app = Router::new()
        .route("/health", get(health))
        .nest("/api", protected)
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive())
        .with_state(state);

    let port: u16 = env::var("PORT")
        .context("PORT must be set")?
        .parse()
        .context("PORT must be a valid u16")?;
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(%addr, "catalog-server listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    let db_ok = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();
    Json(json!({ "status": if db_ok { "ok" } else { "degraded" } }))
}

async fn me(principal: Principal) -> Json<Value> {
    let mut roles: Vec<&String> = principal.roles.iter().collect();
    roles.sort_unstable();
    Json(json!({
        "sub": principal.subject,
        "preferred_username": principal.display_name,
        "email": principal.email,
        "roles": roles,
    }))
}
