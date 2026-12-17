//! Fills a PO Box server with the products and projects of a products document, by calling its
//! API as someone who may edit them.
//!
//! # Why the API, not SQL
//!
//! The server keeps its products in Postgres and reads nothing from a file at start-up: a new
//! environment starts without products, and the people who may edit them add them in PO Box. This
//! tool does what such a person would, for development and for the e2e run, so every entry passes
//! the server's checks, leaves its record of who added it, and reaches the list the server is
//! running on (a row written straight to Postgres would not, until a restart). The document is
//! `tools/po-box-seed/products.json`: the Health-RI products and projects, kept in git so the
//! list can be reviewed and rebuilt.
//!
//! # Running
//!
//! ```text
//! docker compose up -d
//! pnpm nx serve po-box-server    # with INITIAL_PRODUCT_EDITORS set to the editor, see its .env
//! cp tools/po-box-seed/.env.example tools/po-box-seed/.env   # first time only
//! pnpm nx run po-box-seed:run
//! ```
//!
//! Safe to run again: an id that is stored already is left as it is, so nothing an editor changed
//! is undone and only what is missing is added.
//!
//! # Signing in
//!
//! By default it signs in through the Atlassian stand-in (`tools/jira-mock`), which approves at
//! once. For a real Atlassian site, set `PO_BOX_SESSION_COOKIE` to the `pob_session` cookie of
//! someone who may edit (see `.env.example`).

mod api;
mod config;
mod entries;
mod seed;
mod sign_in;

use anyhow::Context;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();

    let config = config::Config::from_env().context("invalid po-box-seed configuration")?;
    let text = std::fs::read_to_string(&config.products_file).with_context(|| {
        format!(
            "could not read the products file {}",
            config.products_file.display()
        )
    })?;
    let entries = entries::entries_from(&text).context("the products file breaks a rule")?;

    let report = seed::run(&config, &entries).await?;

    // The tool's whole output: a command someone runs to see what it did.
    println!(
        "Added {} and left {} that were there already.",
        report.added.len(),
        report.kept.len()
    );
    Ok(())
}
