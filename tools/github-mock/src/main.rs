//! Runs the GitHub mock (see the crate docs for what it is and is not).
//!
//! ```text
//! cp tools/github-mock/.env.example tools/github-mock/.env   # first time only
//! pnpm nx serve github-mock
//! ```
//!
//! Every setting comes from the environment (see `.env.example`); there are no fallbacks.

use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;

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
    let fixtures = PathBuf::from(
        env::var("GITHUB_MOCK_FIXTURES").context("GITHUB_MOCK_FIXTURES must be set")?,
    );

    let (router, mock) = github_mock::app();
    mock.load_dir(&fixtures)
        .with_context(|| format!("could not load the fixtures in {}", fixtures.display()))?;

    // Loopback only: it serves without any authentication.
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("could not listen on {addr}"))?;
    tracing::info!(%addr, "GitHub mock listening");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            // A failed signal handler only means Ctrl-C won't stop it gracefully.
            tokio::signal::ctrl_c().await.ok();
        })
        .await
        .context("server error")
}
