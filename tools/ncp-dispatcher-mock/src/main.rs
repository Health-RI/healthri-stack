//! Runs the National Dispatcher mock (see the crate docs for what it is and is not).
//!
//! ```text
//! cp tools/ncp-dispatcher-mock/.env.example tools/ncp-dispatcher-mock/.env   # first time only
//! pnpm nx serve ncp-dispatcher-mock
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
    let api_key = env::var("NCP_MOCK_API_KEY").context("NCP_MOCK_API_KEY must be set")?;

    let (router, _mock) = ncp_dispatcher_mock::app(&api_key);
    // Loopback only: the mock checks an API key but guards nothing worth protecting, and has
    // unauthenticated control routes.
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("could not listen on {addr}"))?;
    tracing::info!(%addr, "National Dispatcher mock listening");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            // A failed signal handler only means Ctrl-C won't stop it gracefully.
            tokio::signal::ctrl_c().await.ok();
        })
        .await
        .context("server error")
}
