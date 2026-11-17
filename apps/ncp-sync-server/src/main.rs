use std::net::SocketAddr;
use std::time::Instant;

use anyhow::Context;
use ncp_sync_server::config::Config;
use ncp_sync_server::dispatcher::Dispatcher;
use ncp_sync_server::health;
use ncp_sync_server::piveau::Piveau;
use ncp_sync_server::store::PgStore;
use ncp_sync_server::sync::{Engine, Settings};
use sqlx::postgres::PgPoolOptions;
use tokio::time::MissedTickBehavior;
use tower_http::trace::TraceLayer;

/// Run a single sync and exit, instead of serving `/health` and syncing on a timer.
const ONCE_FLAG: &str = "--once";

/// The sync loop and `/health` share the pool; neither needs more than a handful of connections.
const MAX_DB_CONNECTIONS: u32 = 5;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let once = std::env::args().skip(1).any(|arg| arg == ONCE_FLAG);
    let config = Config::from_env()?;

    let db = PgPoolOptions::new()
        .max_connections(MAX_DB_CONNECTIONS)
        .connect(config.database_url.expose())
        .await
        .context("failed to connect to DATABASE_URL")?;
    sqlx::migrate!("./migrations").run(&db).await?;

    let store = PgStore::new(db.clone());
    let engine = Engine::new(
        Piveau::new(
            config.piveau_base_url.clone(),
            config.piveau_catalogue_ids.clone(),
            config.http_timeout,
        )?,
        Dispatcher::new(
            config.dispatcher_base_url.clone(),
            config.dispatcher_api_key.expose(),
            config.http_timeout,
        )?,
        store.clone(),
        Settings {
            pending_timeout: config.sync_pending_timeout,
            max_deletes_per_run: config.sync_max_deletes_per_run,
        },
    );

    if once {
        return run(&engine, &store).await;
    }

    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "ncp-sync-server listening");
    let app = health::router(db).layer(TraceLayer::new_for_http());

    let mut ticks = tokio::time::interval(config.sync_interval);
    // A run that overruns the interval delays the next one instead of starting a burst.
    ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let sync_loop = async {
        loop {
            ticks.tick().await;
            // A failed run is logged and tried again on the next tick.
            if let Err(error) = run(&engine, &store).await {
                tracing::error!(
                    error = format!("{error:#}"),
                    "sync run failed; trying again next run"
                );
            }
        }
    };

    tokio::select! {
        result = axum::serve(listener, app) => result?,
        () = sync_loop => {}
        result = tokio::signal::ctrl_c() => {
            result?;
            tracing::info!("shutting down");
        }
    }
    Ok(())
}

/// One sync run, unless another instance is running one. Logs the run's start and its totals;
/// `Engine::run` logs each dataset's outcome.
async fn run(engine: &Engine<Piveau, PgStore>, store: &PgStore) -> anyhow::Result<()> {
    let Some(lock) = store.try_lock().await? else {
        tracing::info!("another instance is syncing; skipping this run");
        return Ok(());
    };
    tracing::info!("sync run started");
    let started = Instant::now();
    let result = engine.run().await;
    lock.release().await?;
    let summary = result?;
    tracing::info!(
        listed = summary.listed,
        unchanged = summary.unchanged,
        submitted = summary.submitted,
        succeeded = summary.succeeded,
        failed = summary.failed,
        needs_attention = summary.needs_attention,
        unreadable = summary.unreadable,
        invalid = summary.invalid,
        deletes_held = summary.deletes_held,
        duration_ms = started.elapsed().as_millis(),
        "sync run finished"
    );
    Ok(())
}
