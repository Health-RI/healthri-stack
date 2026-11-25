use std::{env, net::SocketAddr, path::PathBuf, time::Duration};

use anyhow::Context;
use axum::middleware;
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware};
use po_box_server::{AppState, health_router, protected_router, public_router};
use po_box_server::{config::Config, products::ProductCatalog};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

/// How long the realm's signing keys are cached before they are fetched again.
const JWKS_CACHE_TTL: Duration = Duration::from_secs(300);

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let products_file =
        PathBuf::from(env::var("PRODUCTS_FILE").context("PRODUCTS_FILE must be set")?);
    let products =
        ProductCatalog::load(&products_file).context("failed to load the products file")?;
    tracing::info!(products = products.all().len(), "products loaded");

    let keycloak = KeycloakAuth::new(KeycloakConfig {
        issuer_url: env::var("KEYCLOAK_ISSUER_URL").context("KEYCLOAK_ISSUER_URL must be set")?,
        audience: env::var("KEYCLOAK_AUDIENCE").ok(),
        jwks_cache_ttl: JWKS_CACHE_TTL,
    });

    let config = Config::from_env()?;
    let state = AppState::new(products, &config)?;

    // The auth layer wraps the protected routes alone; `/health` stays public.
    let api =
        protected_router().route_layer(middleware::from_fn_with_state(keycloak, auth_middleware));

    let (router, _openapi) = health_router()
        .merge(public_router())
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
    tracing::info!(%addr, "po-box-server listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
