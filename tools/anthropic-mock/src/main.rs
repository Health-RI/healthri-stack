//! Runs the Anthropic mock (see the crate docs for what it is and is not).
//!
//! ```text
//! cp tools/anthropic-mock/.env.example tools/anthropic-mock/.env   # first time only
//! pnpm nx serve anthropic-mock
//! ```
//!
//! Every setting comes from the environment (see `.env.example`); there are no fallbacks.

use std::env;
use std::net::SocketAddr;

use anyhow::Context;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let port: u16 = env::var("PORT")
        .context("PORT must be set")?
        .parse()
        .context("PORT must be a valid port")?;

    let (router, _mock) = anthropic_mock::app();

    // Loopback only: it accepts any API key.
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("could not listen on {addr}"))?;
    tracing::info!(%addr, "Anthropic mock listening");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            // A failed signal handler only means Ctrl-C won't stop it gracefully.
            tokio::signal::ctrl_c().await.ok();
        })
        .await
        .context("server error")
}
