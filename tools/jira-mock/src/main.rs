//! Runs the Atlassian OAuth and Jira mock (see the crate docs for what it is and is not).
//!
//! ```text
//! cp tools/jira-mock/.env.example tools/jira-mock/.env   # first time only
//! pnpm nx serve jira-mock
//! ```
//!
//! Every setting comes from the environment (see `.env.example`); there are no fallbacks.

use std::net::SocketAddr;
use std::{env, fs};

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
    let fixture_path = env::var("JIRA_MOCK_FIXTURE").context("JIRA_MOCK_FIXTURE must be set")?;
    let client_id = env::var("JIRA_MOCK_CLIENT_ID").context("JIRA_MOCK_CLIENT_ID must be set")?;
    let client_secret =
        env::var("JIRA_MOCK_CLIENT_SECRET").context("JIRA_MOCK_CLIENT_SECRET must be set")?;

    let (router, mock) = jira_mock::app();
    let fixture = fs::read_to_string(&fixture_path)
        .with_context(|| format!("could not read the fixture {fixture_path}"))?;
    mock.load_json(&fixture)
        .context("the fixture is not valid")?;
    mock.expect_client(&client_id, &client_secret);
    tracing::info!(fixture = %fixture_path, "fixture loaded");

    // Loopback only: it approves every consent screen.
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("could not listen on {addr}"))?;
    tracing::info!(%addr, "Jira mock listening");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            // A failed signal handler only means Ctrl-C won't stop it gracefully.
            tokio::signal::ctrl_c().await.ok();
        })
        .await
        .context("server error")
}
