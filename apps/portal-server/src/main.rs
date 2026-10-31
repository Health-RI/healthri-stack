use std::{env, net::SocketAddr, path::PathBuf, sync::Arc, time::Duration};

use anyhow::Context;
use axum::middleware;
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware};
use portal_server::store::ContentStore;
use portal_server::{AppState, health_router, protected_router, public_router};
use tower_http::{cors::CorsLayer, services::ServeDir, trace::TraceLayer};

/// The route the content's assets are served under; `portal-client` builds asset URLs from it.
const ASSETS_ROUTE: &str = "/assets";
/// The assets' folder inside the content directory.
const ASSETS_DIR: &str = "assets";

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let content_dir = PathBuf::from(env::var("CONTENT_DIR").context("CONTENT_DIR must be set")?);
    let content = ContentStore::load(&content_dir).context("failed to load the portal content")?;
    tracing::info!(pages = content.page_count(), "content loaded");

    let keycloak = KeycloakAuth::new(KeycloakConfig {
        issuer_url: env::var("KEYCLOAK_ISSUER_URL").context("KEYCLOAK_ISSUER_URL must be set")?,
        audience: env::var("KEYCLOAK_AUDIENCE").ok(),
        jwks_cache_ttl: Duration::from_secs(300),
    });

    let state = AppState {
        content: Arc::new(content),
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
        .nest_service(ASSETS_ROUTE, ServeDir::new(content_dir.join(ASSETS_DIR)))
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive());

    let port: u16 = env::var("PORT")
        .context("PORT must be set")?
        .parse()
        .context("PORT must be a valid u16")?;
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(%addr, "portal-server listening");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
