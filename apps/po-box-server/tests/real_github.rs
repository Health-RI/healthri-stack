//! A smoke test against the real GitHub and the real Repomix, which the mocks cannot vouch for:
//! does the commit check answer as expected, is the archive's layout what `archive` unpacks, does
//! Repomix accept the configuration it is given and write the JSON that is read back?
//!
//! It talks to the internet, so it does not run with the other tests. Install the pinned Repomix
//! once, then run it by hand from the workspace root (the entry path is absolute because tests run
//! from the package's folder):
//!
//! ```text
//! pnpm nx run po-box-server:install-repomix
//! NODE_BIN=node REPOMIX_ENTRY=$PWD/apps/po-box-server/repomix/node_modules/repomix/bin/repomix.cjs \
//!   cargo test -p po-box-server --test real_github -- --ignored --nocapture
//! ```
//!
//! It only reads a public repository and prints sizes, not the repository's text. What Repomix does
//! with a hostile repository is checked, without the network, in `real_repomix.rs`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::{env, path::PathBuf, sync::Arc, time::Duration};

use po_box_server::{
    config::{ContextConfig, GitHubConfig},
    context::ProductContext,
    products::ProductCatalog,
};
use url::Url;

const PRODUCTS: &str = r#"{"products": [
    {"id": "img2catalog", "name": "img2catalog", "summary": "s", "description": "d",
     "context": {"repo": "Health-RI/img2catalog", "paths": ["README.md", "CHANGELOG.md"], "source_digest": true},
     "jira": {"project_key": "IMPL", "board_id": 41, "issue_types": {"task": "Task"}}}
]}"#;

#[tokio::test]
#[ignore = "talks to the real GitHub and runs the real Repomix; run it by hand"]
async fn builds_a_products_text_from_the_real_repository_with_the_real_repomix() {
    let work = tempfile::tempdir().unwrap();
    let dir = work.path().to_owned();
    let config = ContextConfig {
        github: GitHubConfig {
            api_base_url: Url::parse("https://api.github.com").unwrap(),
            archive_base_url: Url::parse("https://codeload.github.com").unwrap(),
        },
        dir: dir.clone(),
        check_interval: Duration::from_secs(3600),
        node_bin: PathBuf::from(env::var("NODE_BIN").expect("NODE_BIN must be set")),
        repomix_entry: PathBuf::from(env::var("REPOMIX_ENTRY").expect("REPOMIX_ENTRY must be set")),
    };
    let context = Arc::new(ProductContext::new(&config).unwrap());
    let catalog = ProductCatalog::from_json(PRODUCTS).unwrap();
    let product = catalog.get("img2catalog").unwrap();

    let started = std::time::Instant::now();
    context.wait_until_ready(product).await;
    let elapsed = started.elapsed();

    let text = context.get("img2catalog").expect("a text was built");
    println!(
        "built {} characters in {elapsed:?}; has README: {}, has source outline: {}",
        text.chars().count(),
        text.contains("## README.md"),
        text.contains("## Source code (compressed)")
    );
    assert!(text.contains("## README.md"));
    assert!(text.contains("## Source code (compressed)"));
    assert!(
        dir.join("img2catalog.build.json").exists(),
        "what the text was built from was kept"
    );
}
