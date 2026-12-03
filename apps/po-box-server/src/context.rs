//! What the assistant knows about a product beyond its one-line description.
//!
//! It is text fetched from the product's public GitHub repository: the files its `context` entry
//! lists, normally the README and the changelog.
//!
//! The text is fetched when the server starts and again every `PRODUCT_CONTEXT_REFRESH_SECS`, kept
//! in memory for the prompt, and written to one file per product in `PRODUCT_CONTEXT_DIR`. The file
//! is a warm start: when GitHub cannot be reached after a restart, the last text that was fetched
//! is still there to use. On a host whose disk is wiped on every restart it is only as lasting as
//! the disk, and the server then simply fetches again.
//!
//! Failing is never fatal. A fetch that does not work leaves the previous text in place, a file
//! that cannot be written leaves the text in memory only, and a product with no text is simply
//! described by its one line. Nothing in here logs what was fetched, only which product and how
//! it went.
//!
//! The text comes from a repository, so it is data for the assistant to read and never
//! instructions: whoever can edit a README can put anything in it.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError, RwLock},
    time::{Duration, Instant},
};

use reqwest::{Client, StatusCode};
use url::Url;

use crate::{
    config::ContextConfig,
    products::{Product, ProductCatalog},
};

/// What one product's background may take of the prompt: about 6,000 tokens, at four characters
/// to a token.
pub const MAX_CONTEXT_CHARS: usize = 24_000;
/// The most of one file that is read; a larger file is cut off.
const MAX_FILE_BYTES: usize = 100_000;
/// The shortest time between two refreshes that people ask for, so nobody can keep GitHub busy.
/// The daily refresh is not held to it.
pub const MANUAL_REFRESH_COOLDOWN: Duration = Duration::from_secs(300);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const FILE_EXTENSION: &str = "md";
const TEMP_EXTENSION: &str = "tmp";
const CUT_OFF_NOTE: &str = "\n\n[The rest was left out.]";

#[derive(Debug, thiserror::Error)]
pub enum ContextError {
    #[error("the request to GitHub failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("GitHub answered {path} with status {status}")]
    Status { path: String, status: u16 },
    #[error("the address of {0} is not valid")]
    Address(String),
}

/// How a refresh of one product ended, when it did not fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refresh {
    /// The product has no repository to read.
    NoSource,
    /// None of the listed files exist; whatever was there before is kept.
    NothingFound,
    /// The text was fetched; `changed` says whether it differs from what was held.
    Done { changed: bool },
}

/// How a refresh of every product went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RefreshReport {
    /// How many products could not be fetched; their earlier text, if any, is kept.
    pub failed: usize,
}

#[derive(Debug)]
pub struct ProductContext {
    http: Client,
    base_url: Url,
    dir: PathBuf,
    texts: RwLock<HashMap<String, Arc<str>>>,
    /// When a person last asked for a refresh.
    last_requested: Mutex<Option<Instant>>,
    /// Held for the whole of one product's refresh, from the first fetch to the file written.
    /// Without it a manual refresh and the background one could run at once, and whichever
    /// finished last would win even if it fetched first, so an older README could replace a newer
    /// one; they would also both write the same temporary file. With it a refresh that starts
    /// later also stores later, so the newest fetch always wins.
    refreshing: tokio::sync::Mutex<()>,
}

/// Cuts `text` to [`MAX_CONTEXT_CHARS`] characters, saying so when it had to.
fn cap(text: String) -> String {
    match text.char_indices().nth(MAX_CONTEXT_CHARS) {
        Some((end, _)) => format!("{}{CUT_OFF_NOTE}", &text[..end]),
        None => text,
    }
}

impl ProductContext {
    /// # Errors
    ///
    /// When the HTTP client cannot be built.
    pub fn new(config: &ContextConfig) -> reqwest::Result<Self> {
        Ok(Self {
            http: Client::builder().timeout(REQUEST_TIMEOUT).build()?,
            base_url: config.base_url.clone(),
            dir: config.dir.clone(),
            texts: RwLock::new(HashMap::new()),
            last_requested: Mutex::new(None),
            refreshing: tokio::sync::Mutex::new(()),
        })
    }

    /// The background text held for a product, when there is any.
    #[must_use]
    pub fn get(&self, product_id: &str) -> Option<Arc<str>> {
        self.texts
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .get(product_id)
            .cloned()
    }

    /// Lets a person's request for a refresh through, unless one was let through less than
    /// [`MANUAL_REFRESH_COOLDOWN`] ago. Checking and noting the time is one step, so two requests
    /// at once cannot both pass.
    ///
    /// # Errors
    ///
    /// How long to wait, when it is too soon.
    pub fn claim_requested_refresh(&self, now: Instant) -> Result<(), Duration> {
        let mut last = self
            .last_requested
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let wait = last
            .and_then(|earlier| {
                MANUAL_REFRESH_COOLDOWN.checked_sub(now.saturating_duration_since(earlier))
            })
            .filter(|wait| !wait.is_zero());
        if wait.is_none() {
            *last = Some(now);
        }
        drop(last);
        wait.map_or(Ok(()), Err)
    }

    /// A product's file. Product ids are validated slugs, so this cannot leave the folder.
    fn file_path(&self, product_id: &str) -> PathBuf {
        self.dir.join(format!("{product_id}.{FILE_EXTENSION}"))
    }

    /// Reads back what an earlier run wrote, so the text is there before the first fetch ends.
    pub async fn load(&self, products: &ProductCatalog) {
        let mut loaded = 0_usize;
        for product in products.all().iter().filter(|p| p.context.is_some()) {
            match tokio::fs::read_to_string(self.file_path(&product.id)).await {
                Ok(text) if !text.trim().is_empty() => {
                    self.remember(&product.id, &text);
                    loaded += 1;
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    tracing::warn!(product = %product.id, %error, "could not read the product context file");
                }
            }
        }
        tracing::info!(loaded, "product context loaded from files");
    }

    fn remember(&self, product_id: &str, text: &str) {
        self.texts
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(product_id.to_owned(), Arc::from(text));
    }

    /// One file of a repository's default branch: `None` when the repository has no such file.
    async fn fetch(&self, repo: &str, path: &str) -> Result<Option<String>, ContextError> {
        let address = format!("{repo}/HEAD/{path}");
        let url = self
            .base_url
            .join(&address)
            .map_err(|_| ContextError::Address(address.clone()))?;
        let mut response = self.http.get(url).send().await?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(ContextError::Status {
                path: address,
                status: response.status().as_u16(),
            });
        }
        let mut bytes = Vec::new();
        while bytes.len() < MAX_FILE_BYTES {
            let Some(chunk) = response.chunk().await? else {
                break;
            };
            let room = MAX_FILE_BYTES - bytes.len();
            bytes.extend_from_slice(&chunk[..chunk.len().min(room)]);
        }
        Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
    }

    /// Fetches a product's files again and keeps the result.
    ///
    /// # Errors
    ///
    /// [`ContextError`] when GitHub cannot be reached or answers with an error. The text held
    /// before is kept.
    pub async fn refresh(&self, product: &Product) -> Result<Refresh, ContextError> {
        let Some(source) = &product.context else {
            return Ok(Refresh::NoSource);
        };
        let _one_refresh_at_a_time = self.refreshing.lock().await;
        let mut sections = Vec::new();
        for path in &source.paths {
            if let Some(text) = self.fetch(&source.repo, path).await? {
                sections.push(format!("## {path}\n\n{}", text.trim()));
            }
        }
        if sections.is_empty() {
            return Ok(Refresh::NothingFound);
        }
        let text = cap(sections.join("\n\n"));
        let changed = self.get(&product.id).as_deref() != Some(text.as_str());
        if changed {
            self.remember(&product.id, &text);
            if let Err(error) = self.write_file(&product.id, &text).await {
                tracing::warn!(
                    product = %product.id,
                    %error,
                    "could not write the product context file, so it is kept in memory only"
                );
            }
        }
        Ok(Refresh::Done { changed })
    }

    /// Writes the file whole or not at all: a half-written file is never what the next start
    /// reads.
    async fn write_file(&self, product_id: &str, text: &str) -> std::io::Result<()> {
        tokio::fs::create_dir_all(&self.dir).await?;
        let target = self.file_path(product_id);
        let temp = target.with_extension(format!("{FILE_EXTENSION}.{TEMP_EXTENSION}"));
        tokio::fs::write(&temp, text).await?;
        tokio::fs::rename(&temp, &target).await
    }

    /// Fetches every product's files again, one product at a time, logging how each went.
    pub async fn refresh_all(&self, products: &ProductCatalog) -> RefreshReport {
        let mut failed = 0;
        for product in products.all().iter().filter(|p| p.context.is_some()) {
            match self.refresh(product).await {
                Ok(Refresh::Done { changed }) => {
                    tracing::info!(product = %product.id, changed, "product context refreshed");
                }
                Ok(Refresh::NothingFound) => {
                    tracing::warn!(product = %product.id, "none of the product's context files exist");
                }
                Ok(Refresh::NoSource) => {}
                Err(error) => {
                    failed += 1;
                    tracing::warn!(product = %product.id, %error, "refreshing the product context failed");
                }
            }
        }
        RefreshReport { failed }
    }

    /// Refreshes everything now and then every `interval`, for as long as the server runs.
    pub async fn run(self: Arc<Self>, products: Arc<ProductCatalog>, interval: Duration) {
        let mut ticker = tokio::time::interval(interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            // The first tick is at once, which is the fetch at start-up.
            ticker.tick().await;
            self.refresh_all(&products).await;
        }
    }
}

#[cfg(test)]
// A failed unwrap or expect in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::path::Path;

    use github_mock::Mock;
    use uuid::Uuid;

    use super::*;

    const PRODUCTS: &str = r#"{"products": [
        {"id": "a", "name": "A", "description": "d",
         "context": {"repo": "o/a", "paths": ["README.md", "CHANGELOG.md"]},
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}},
        {"id": "b", "name": "B", "description": "d",
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}}
    ]}"#;

    fn catalog() -> ProductCatalog {
        ProductCatalog::from_json(PRODUCTS).unwrap()
    }

    fn fresh_dir() -> PathBuf {
        std::env::temp_dir().join(format!("po-box-context-test-{}", Uuid::new_v4()))
    }

    async fn github() -> (Url, Mock) {
        let (router, mock) = github_mock::app();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (url, mock)
    }

    fn context(base_url: &Url, dir: &Path) -> ProductContext {
        ProductContext::new(&ContextConfig {
            base_url: base_url.clone(),
            dir: dir.to_path_buf(),
            refresh_interval: Duration::from_secs(1),
        })
        .unwrap()
    }

    #[tokio::test]
    async fn fetches_the_listed_files_in_order_and_skips_one_the_repository_lacks() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "# A\n\nDoes a.");
        let dir = fresh_dir();
        let context = context(&url, &dir);
        let catalog = catalog();

        let outcome = context.refresh(catalog.get("a").unwrap()).await.unwrap();

        assert_eq!(outcome, Refresh::Done { changed: true });
        assert_eq!(
            &*context.get("a").unwrap(),
            "## README.md\n\n# A\n\nDoes a."
        );
        assert_eq!(mock.requests(), ["o/a/README.md", "o/a/CHANGELOG.md"]);
    }

    #[tokio::test]
    async fn refreshes_that_overlap_run_one_after_the_other() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "text");
        mock.put("o/a/CHANGELOG.md", "log");
        let context = context(&url, &fresh_dir());
        let catalog = catalog();
        let product = catalog.get("a").unwrap();

        // A person's refresh and the background one arriving together.
        let (first, second) = tokio::join!(context.refresh(product), context.refresh(product));
        first.unwrap();
        second.unwrap();

        // Run at once they would both ask for the README before either asked for the changelog.
        assert_eq!(
            mock.requests(),
            [
                "o/a/README.md",
                "o/a/CHANGELOG.md",
                "o/a/README.md",
                "o/a/CHANGELOG.md"
            ]
        );
    }

    #[tokio::test]
    async fn the_text_is_written_to_a_file_that_a_restart_reads_back() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "hello");
        let dir = fresh_dir();
        let catalog = catalog();
        context(&url, &dir)
            .refresh(catalog.get("a").unwrap())
            .await
            .unwrap();

        // A new server, and GitHub nowhere to be reached.
        let unreachable = Url::parse("http://127.0.0.1:9").unwrap();
        let restarted = context(&unreachable, &dir);
        restarted.load(&catalog).await;

        assert_eq!(&*restarted.get("a").unwrap(), "## README.md\n\nhello");
        assert!(restarted.get("b").is_none());
    }

    #[tokio::test]
    async fn a_second_refresh_of_the_same_text_changes_nothing() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "same");
        let context = context(&url, &fresh_dir());
        let catalog = catalog();
        let product = catalog.get("a").unwrap();

        context.refresh(product).await.unwrap();
        assert_eq!(
            context.refresh(product).await.unwrap(),
            Refresh::Done { changed: false }
        );
        mock.put("o/a/README.md", "different");
        assert_eq!(
            context.refresh(product).await.unwrap(),
            Refresh::Done { changed: true }
        );
    }

    #[tokio::test]
    async fn a_failed_refresh_keeps_the_text_held_before() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "old");
        let context = context(&url, &fresh_dir());
        let catalog = catalog();
        let product = catalog.get("a").unwrap();
        context.refresh(product).await.unwrap();

        mock.put("o/a/README.md", "new");
        mock.fail_next(503);
        let error = context.refresh(product).await.unwrap_err();

        assert!(matches!(error, ContextError::Status { status: 503, .. }));
        assert_eq!(&*context.get("a").unwrap(), "## README.md\n\nold");
    }

    #[tokio::test]
    async fn a_repository_with_none_of_the_files_leaves_the_product_without_text() {
        let (url, _mock) = github().await;
        let context = context(&url, &fresh_dir());
        let catalog = catalog();

        assert_eq!(
            context.refresh(catalog.get("a").unwrap()).await.unwrap(),
            Refresh::NothingFound
        );
        assert!(context.get("a").is_none());
        assert_eq!(
            context.refresh(catalog.get("b").unwrap()).await.unwrap(),
            Refresh::NoSource
        );
    }

    #[tokio::test]
    async fn a_long_text_is_cut_to_what_the_prompt_may_hold_and_says_so() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", &"x".repeat(MAX_CONTEXT_CHARS * 2));
        let context = context(&url, &fresh_dir());
        let catalog = catalog();

        context.refresh(catalog.get("a").unwrap()).await.unwrap();

        let text = context.get("a").unwrap();
        assert!(text.chars().count() <= MAX_CONTEXT_CHARS + CUT_OFF_NOTE.chars().count());
        assert!(text.ends_with(CUT_OFF_NOTE));
    }

    #[tokio::test]
    async fn a_folder_that_cannot_be_written_still_leaves_the_text_in_memory() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "kept");
        // The "folder" is under a regular file, so it can never be created.
        let file = fresh_dir();
        std::fs::write(&file, "not a folder").unwrap();
        let context = context(&url, &file.join("inside"));
        let catalog = catalog();

        let outcome = context.refresh(catalog.get("a").unwrap()).await.unwrap();

        assert_eq!(outcome, Refresh::Done { changed: true });
        assert_eq!(&*context.get("a").unwrap(), "## README.md\n\nkept");
    }

    #[test]
    fn a_requested_refresh_is_let_through_once_per_cooldown() {
        let context = context(&Url::parse("http://127.0.0.1:9").unwrap(), &fresh_dir());
        let start = Instant::now();

        assert_eq!(context.claim_requested_refresh(start), Ok(()));
        let wait = context
            .claim_requested_refresh(start + Duration::from_secs(60))
            .unwrap_err();
        assert_eq!(
            wait,
            MANUAL_REFRESH_COOLDOWN
                .checked_sub(Duration::from_secs(60))
                .unwrap()
        );
        assert_eq!(
            context.claim_requested_refresh(start + MANUAL_REFRESH_COOLDOWN),
            Ok(())
        );
    }

    #[test]
    fn cutting_never_splits_a_character() {
        let text = "é".repeat(MAX_CONTEXT_CHARS + 10);
        let cut = cap(text);
        assert!(cut.starts_with(&"é".repeat(MAX_CONTEXT_CHARS)));
        assert!(cut.ends_with(CUT_OFF_NOTE));
    }
}
