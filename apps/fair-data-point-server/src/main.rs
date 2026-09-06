mod error;
mod metadata_schemas;
mod rdf_index;
mod rdf_response;
mod resources;
mod schema_composition;
mod schema_drafts;
mod schema_versions;
mod sparql;

use std::{env, net::SocketAddr, path::Path, sync::Arc, time::Duration};

use anyhow::Context;
use auth_core::Principal;
use axum::{
    Router,
    extract::State,
    middleware,
    response::Json,
    routing::{get, post},
};
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware};
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use triple_store::TripleStore;

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) db: sqlx::PgPool,
    pub(crate) triple_store: Arc<TripleStore>,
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
    rdf_index::backfill_target_classes(&db).await?;

    let triple_store_dir = env::var("TRIPLE_STORE_DIR").context("TRIPLE_STORE_DIR must be set")?;
    // RocksDB's own "create if missing" only creates the final path component, not its
    // ancestors, so any missing parent directories must be created first.
    std::fs::create_dir_all(&triple_store_dir)
        .with_context(|| format!("failed to create TRIPLE_STORE_DIR at {triple_store_dir}"))?;
    let triple_store = TripleStore::open(Path::new(&triple_store_dir))?;
    if triple_store.is_empty()? {
        rdf_index::reindex_all(&triple_store, &db).await?;
    }

    let keycloak = KeycloakAuth::new(KeycloakConfig {
        issuer_url: env::var("KEYCLOAK_ISSUER_URL").context("KEYCLOAK_ISSUER_URL must be set")?,
        audience: env::var("KEYCLOAK_AUDIENCE").ok(),
        jwks_cache_ttl: Duration::from_secs(300),
    });

    let state = AppState {
        db,
        triple_store: Arc::new(triple_store),
    };

    let protected = Router::new()
        .route("/me", get(me))
        .route(
            "/metadata-schemas",
            post(metadata_schemas::create).get(metadata_schemas::list),
        )
        .route("/metadata-schemas/preview", post(metadata_schemas::preview))
        .route("/metadata-schemas/{id}", get(metadata_schemas::get_one))
        .route(
            "/metadata-schemas/{id}/draft",
            get(schema_drafts::get_one)
                .post(schema_drafts::create)
                .put(schema_drafts::update)
                .delete(schema_drafts::delete),
        )
        .route(
            "/metadata-schemas/{id}/draft/compatibility",
            get(schema_drafts::compatibility),
        )
        .route(
            "/metadata-schemas/{id}/versions",
            get(schema_versions::list).post(schema_versions::release),
        )
        .route(
            "/metadata-schemas/{id}/versions/{version}",
            get(schema_versions::get_one),
        )
        .route(
            "/metadata-schemas/{id}/resources",
            post(resources::submit).get(resources::list_for_schema),
        )
        .route(
            "/resources/{id}",
            get(resources::get_one).put(resources::update),
        )
        .route(
            "/search/sparql",
            get(sparql::query_get).post(sparql::query_post),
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
    tracing::info!(%addr, "fair-data-point-server listening");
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
