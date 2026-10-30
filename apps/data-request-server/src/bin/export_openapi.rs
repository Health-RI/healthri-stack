//! Writes this server's `OpenAPI` 3 document (derived from the same route topology `main.rs`
//! serves) to the path given as the first CLI argument. Needs no environment variable: the routers
//! need only their `AppState` *type*, never a value, to describe every route. Run via the
//! `generate-openapi` Nx target on this project.

use std::{env, fs};

use anyhow::Context;
use data_request_server::{health_router, protected_router};

fn main() -> anyhow::Result<()> {
    let output_path = env::args()
        .nth(1)
        .context("usage: export_openapi <output-path>")?;

    let (_, openapi) = health_router()
        .nest("/api", protected_router())
        .split_for_parts();
    let json = openapi
        .to_pretty_json()
        .context("failed to serialize OpenAPI document")?;
    fs::write(&output_path, json)
        .with_context(|| format!("failed to write OpenAPI document to {output_path}"))?;
    Ok(())
}
