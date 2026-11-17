use std::net::SocketAddr;

use anyhow::Context;
use ncp_sync_server::config::Config;
use ncp_sync_server::health;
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
        .connect(&config.database_url)
        .await
        .context("failed to connect to DATABASE_URL")?;
    sqlx::migrate!("./migrations").run(&db).await?;

    if once {
        run_once();
        return Ok(());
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
            run_once();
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

/// One sync run. Nothing to sync yet: the CKAN and Dispatcher clients come next.
fn run_once() {
    tracing::info!("sync run: nothing to do yet");
}
