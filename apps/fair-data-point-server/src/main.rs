mod error;
mod metadata_schemas;
mod rdf_response;
mod resources;

use std::{env, net::SocketAddr, time::Duration};

use anyhow::Context;
use axum::{
    Router,
    extract::State,
    middleware,
    response::Json,
    routing::{get, post},
};
use keycloak_auth::{Claims, KeycloakAuth, KeycloakConfig, auth_middleware};
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) db: sqlx::PgPool,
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

    let keycloak = KeycloakAuth::new(KeycloakConfig {
        issuer_url: env::var("KEYCLOAK_ISSUER_URL").context("KEYCLOAK_ISSUER_URL must be set")?,
        audience: env::var("KEYCLOAK_AUDIENCE").ok(),
        jwks_cache_ttl: Duration::from_secs(300),
    });

    let state = AppState { db };

    let protected = Router::new()
        .route("/me", get(me))
        .route(
            "/metadata-schemas",
            post(metadata_schemas::create).get(metadata_schemas::list),
        )
        .route("/metadata-schemas/{id}", get(metadata_schemas::get_one))
        .route(
            "/metadata-schemas/{id}/resources",
            post(resources::submit).get(resources::list_for_schema),
        )
        .route("/resources/{id}", get(resources::get_one))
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

async fn me(claims: Claims) -> Json<Value> {
    Json(json!({
        "sub": claims.sub,
        "preferred_username": claims.preferred_username,
        "email": claims.email,
    }))
}
