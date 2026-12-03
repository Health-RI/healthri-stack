use std::{env, net::SocketAddr, path::PathBuf, sync::Arc};

use anyhow::Context;
use axum::{
    http::{HeaderValue, Method, header::CONTENT_TYPE},
    middleware,
};
use po_box_server::{
    AppState, health_router, protected_router, public_router, session::require_session,
};
use po_box_server::{config::Config, products::ProductCatalog};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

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

    let config = Config::from_env()?;
    let state = AppState::new(products, &config)?;

    // What an earlier run fetched is there at once; fetching again (now, then every interval)
    // happens in the background, so a slow or unreachable GitHub never delays the server.
    state.context.load(&state.products).await;
    tokio::spawn(
        Arc::clone(&state.context)
            .run(Arc::clone(&state.products), config.context.refresh_interval),
    );

    // The session check wraps the protected routes alone; `/health` and the sign-in routes stay
    // public.
    let api = protected_router().route_layer(middleware::from_fn_with_state(
        state.clone(),
        require_session,
    ));

    // Only the client may call the API from a browser, and with its session cookie.
    let cors = CorsLayer::new()
        .allow_origin(HeaderValue::from_str(&state.client_origin())?)
        .allow_credentials(true)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([CONTENT_TYPE]);

    let (router, _openapi) = health_router()
        .merge(public_router())
        .nest("/api", api)
        .with_state(state)
        .split_for_parts();

    let app = router.layer(TraceLayer::new_for_http()).layer(cors);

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
