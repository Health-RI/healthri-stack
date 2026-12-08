//! Writes this server's `OpenAPI` 3 document (derived from the same route topology `main.rs`
//! serves) to the path given as the first CLI argument. Deliberately dependency-free — no
//! database connection, Keycloak config, or other env var — since `health_router`/
//! `protected_router`/`public_router` need only their `AppState` *type*, never a real value, to describe every
//! route's shape. Run via the `generate-openapi` Nx target on this project.

use std::{env, fs};

use anyhow::Context;
use fair_data_point_server::{health_router, open_router, protected_router, public_router};

fn main() -> anyhow::Result<()> {
    let output_path = env::args()
        .nth(1)
        .context("usage: export_openapi <output-path>")?;

    let (_, openapi) = health_router()
        .nest(
            "/api",
            protected_router()
                .merge(open_router())
                .merge(public_router()),
        )
        .split_for_parts();
    let json = openapi
        .to_pretty_json()
        .context("failed to serialize OpenAPI document")?;
    fs::write(&output_path, json)
        .with_context(|| format!("failed to write OpenAPI document to {output_path}"))?;
    Ok(())
}
