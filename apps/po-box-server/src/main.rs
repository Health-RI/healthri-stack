use std::{env, net::SocketAddr, path::PathBuf, sync::Arc};

use anyhow::Context;
use axum::middleware;
use po_box_server::{
    AppState,
    catalog_loader::load_catalog,
    catalog_postgres::{self, PgCatalogRepository},
    catalog_repository::CatalogRepository,
    config::{CatalogConfig, Config},
    cors::cors_layer,
    difficulty::DifficultyMatrix,
    health_router,
    product_admin::ROLE_PRODUCT_EDITOR,
    product_store::ProductStore,
    protected_router, public_router,
    retention::Retention,
    role_grants::{PgRoleGrants, RoleGrants},
    session::require_session,
    ticket_log::{PgTicketLog, TicketLog},
};
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let config = Config::from_env()?;
    let catalog_config = CatalogConfig::from_env()?;

    let database = catalog_postgres::connect(&catalog_config.database_url).await?;
    let repository = Arc::new(PgCatalogRepository::new(database.clone()));
    let catalog = load_catalog(repository.as_ref())
        .await
        .context("failed to load the products and projects")?;
    // Checked against the allowed GitHub organisations as well: what is stored must hold to the
    // rules a change is held to, so a hand edit of the database cannot get past them.
    let products = ProductStore::new(
        catalog,
        Arc::clone(&repository) as Arc<dyn CatalogRepository>,
        config.product_editing.github_owners.clone(),
    )
    .context("the stored products and projects break a rule")?;
    tracing::info!(products = products.entries().len(), "products loaded");

    // Who may edit is kept in the database. The first editors come from the settings, once, when
    // nobody holds the role yet; after that the settings change nothing.
    let roles = Arc::new(PgRoleGrants::new(database.clone()));
    let granted = roles
        .grant_if_unheld(ROLE_PRODUCT_EDITOR, &config.product_editing.initial_editors)
        .await
        .context("could not give the first editors their role")?;
    tracing::info!(granted, "first product editors");

    let difficulty_file = PathBuf::from(
        env::var("DIFFICULTY_MATRIX_FILE").context("DIFFICULTY_MATRIX_FILE must be set")?,
    );
    let difficulty = DifficultyMatrix::load(&difficulty_file)
        .context("failed to load the difficulty matrix file")?;
    tracing::info!(
        levels = difficulty.levels().len(),
        "difficulty matrix loaded"
    );

    let ticket_log = Arc::new(PgTicketLog::new(database));

    // Records about people (who changed a product, who made a ticket) are kept 24 months and
    // removed after that, now and every day.
    let _purging =
        Retention::new(repository, Arc::clone(&ticket_log) as Arc<dyn TicketLog>).spawn();

    let state = AppState::new(products, roles, ticket_log, difficulty, &config)?;

    // What an earlier run built is there at once. Nothing is fetched now and nothing on a timer:
    // the repository is looked at when someone opens a chat for the product (see `context`).
    state.context.load(&state.products.snapshot()).await;

    // The session check wraps the protected routes alone; `/health` and the sign-in routes stay
    // public.
    let api = protected_router().route_layer(middleware::from_fn_with_state(
        state.clone(),
        require_session,
    ));

    // Only the client may call the API from a browser, and with its session cookie.
    let cors = cors_layer(&state.client_origin())?;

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
