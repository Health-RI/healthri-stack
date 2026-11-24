use std::{env, net::SocketAddr, path::Path, sync::Arc, time::Duration};

use anyhow::Context;
use axum::routing::get;
use axum::{Json, middleware};
use fair_data_point_server::{
    About, AppState, audit, backfill_field_values, backfill_summaries, health_router, json_errors,
    open_router, protected_router, public_router, rdf_index,
};
use keycloak_auth::{KeycloakAuth, KeycloakConfig, auth_middleware, optional_auth_middleware};
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use triple_store::{QueryLimits, TripleStore};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let database_url = env::var("DATABASE_URL").context("DATABASE_URL must be set")?;
    // Read before anything is migrated or opened, so a missing value stops startup untouched.
    let retention_days = audit::parse_retention_days(
        &env::var("AUDIT_LOG_RETENTION_DAYS").context("AUDIT_LOG_RETENTION_DAYS must be set")?,
    )
    .map_err(anyhow::Error::msg)?;
    let db = PgPoolOptions::new()
        .max_connections(10)
        .connect(&database_url)
        .await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    rdf_index::backfill_target_classes(&db).await?;
    rdf_index::backfill_content_hash(&db).await?;
    let derived = backfill_summaries(&db).await?;
    if derived > 0 {
        tracing::info!(count = derived, "derived summaries for existing resources");
    }
    let indexed = backfill_field_values(&db).await?;
    if indexed > 0 {
        tracing::info!(
            count = indexed,
            "indexed the field values of existing resources"
        );
    }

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

    let sparql_limits = QueryLimits {
        timeout: Duration::from_secs(
            env::var("SPARQL_TIMEOUT_SECONDS")
                .context("SPARQL_TIMEOUT_SECONDS must be set")?
                .parse()
                .context("SPARQL_TIMEOUT_SECONDS must be a whole number of seconds")?,
        ),
        max_results: env::var("SPARQL_MAX_RESULTS")
            .context("SPARQL_MAX_RESULTS must be set")?
            .parse()
            .context("SPARQL_MAX_RESULTS must be a whole number")?,
    };

    spawn_audit_purge(db.clone(), retention_days);

    let about = About {
        title: env::var("FDP_TITLE").context("FDP_TITLE must be set")?,
        description: env::var("FDP_DESCRIPTION").context("FDP_DESCRIPTION must be set")?,
        publisher: env::var("FDP_PUBLISHER").context("FDP_PUBLISHER must be set")?,
    };

    let state = AppState {
        db,
        triple_store: Arc::new(triple_store),
        sparql_limits,
        about: Arc::new(about),
    };

    // Each auth layer wraps its own routes before they are merged: the protected ones refuse a
    // request without a valid token, the open ones serve it as an anonymous caller (and still
    // refuse a token that is sent but invalid), and the public ones never look at one.
    let api = protected_router()
        .route_layer(middleware::from_fn_with_state(
            keycloak.clone(),
            auth_middleware,
        ))
        .merge(open_router().route_layer(middleware::from_fn_with_state(
            keycloak,
            optional_auth_middleware,
        )))
        .merge(public_router());

    let (router, openapi) = health_router()
        .nest("/api", api)
        .with_state(state)
        .split_for_parts();
    // The API describes itself, to anyone: the document says what is public and what needs a token.
    let openapi = Arc::new(openapi);
    let router = router.route(
        "/api/openapi.json",
        get(move || {
            let openapi = Arc::clone(&openapi);
            async move { Json(openapi) }
        }),
    );

    let app = router
        .layer(middleware::from_fn(json_errors))
        .layer(TraceLayer::new_for_http())
        .layer(CorsLayer::permissive());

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

/// Purges audit entries older than `retention_days` now and every [`audit::PURGE_INTERVAL`]. A
/// failed run is logged and tried again at the next tick; the log names counts, never people.
fn spawn_audit_purge(db: sqlx::PgPool, retention_days: u32) {
    tokio::spawn(async move {
        let mut ticks = tokio::time::interval(audit::PURGE_INTERVAL);
        loop {
            ticks.tick().await;
            let cutoff = audit::retention_cutoff(chrono::Utc::now(), retention_days);
            match audit::purge(&db, cutoff).await {
                Ok(purged) if purged.entries > 0 || purged.users > 0 => tracing::info!(
                    entries = purged.entries,
                    users = purged.users,
                    "purged audit entries past their retention"
                ),
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "could not purge the audit log"),
            }
        }
    });
}
