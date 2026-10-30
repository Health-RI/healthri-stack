//! Runs the Dataverse mock (see the crate docs for what it is and is not).
//!
//! ```text
//! cp tools/dataverse-mock/.env.example tools/dataverse-mock/.env   # first time only
//! pnpm nx serve dataverse-mock
//! ```
//!
//! Every setting comes from the environment (see `.env.example`); there are no fallbacks.

use std::env;

use anyhow::Context;
use dataverse_mock::{MockConfig, app};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let port = env::var("PORT").context("PORT must be set")?;
    let config = MockConfig {
        client_id: env::var("DATAVERSE_MOCK_CLIENT_ID")
            .context("DATAVERSE_MOCK_CLIENT_ID must be set")?,
        client_secret: env::var("DATAVERSE_MOCK_CLIENT_SECRET")
            .context("DATAVERSE_MOCK_CLIENT_SECRET must be set")?,
    };

    let (router, _state) = app(config);
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}"))
        .await
        .with_context(|| format!("could not listen on port {port}"))?;
    tracing::info!(port, "dataverse mock listening");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            // A failed signal handler only means Ctrl-C won't stop it gracefully.
            tokio::signal::ctrl_c().await.ok();
        })
        .await
        .context("server error")
}
