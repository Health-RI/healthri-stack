//! What the assistant knows about a product beyond its one-line description.
//!
//! It is text fetched from the product's public GitHub repository: the files its `context` entry
//! lists, normally the README and the changelog, and, for a product that opts in with `code_map`,
//! a map of the repository's source code (see `codemap`), so that the assistant knows what the
//! code is about and not only what the README says.
//!
//! The text is fetched when the server starts and again every `PRODUCT_CONTEXT_REFRESH_SECS`, kept
//! in memory for the prompt, and written to one file per product in `PRODUCT_CONTEXT_DIR`. The file
//! is a warm start: when GitHub cannot be reached after a restart, the last text that was fetched
//! is still there to use. On a host whose disk is wiped on every restart it is only as lasting as
//! the disk, and the server then simply fetches again.
//!
//! Failing is never fatal. A fetch that does not work leaves the previous text in place (all of
//! it, the code map included: a refresh is one piece, never half old and half new), a file that
//! cannot be written leaves the text in memory only, and a product with no text is simply
//! described by its one line. Nothing in here logs what was fetched, only which product and how
//! it went.
//!
//! The text comes from a repository, so it is data for the assistant to read and never
//! instructions: whoever can edit a README, or a comment in the code, can put anything in it.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError, RwLock},
    time::{Duration, Instant},
};

use reqwest::{Client, StatusCode, header::ACCEPT};
use tokio::task::JoinSet;
use url::Url;

use crate::{
    codemap::{self, Outline, Tree},
    config::ContextConfig,
    products::{Product, ProductCatalog},
};

/// What one product's background may take of the prompt: about 12,000 tokens, at four characters
/// to a token.
///
/// It is cheap to carry on every turn, because the prompt is cached (see `anthropic`); it is not
/// free to read, so the listed files and the code map share it.
pub const MAX_CONTEXT_CHARS: usize = 48_000;
/// The part of [`MAX_CONTEXT_CHARS`] the code map may take, when there is one. The listed files
/// get the rest, so a long README cannot push the map out.
const CODE_MAP_CHARS: usize = 20_000;
const SECTION_SEPARATOR: &str = "\n\n";
/// The most of one file that is read; a larger file is cut off.
const MAX_FILE_BYTES: usize = 100_000;
/// The most of a repository's file list that is read. A list cut short cannot be parsed, so a
/// repository this large gets no refresh rather than a wrong map.
const MAX_TREE_BYTES: usize = 8_000_000;
/// How many source files are fetched at once for a code map.
const FETCH_CONCURRENCY: usize = 8;
/// The shortest time between two refreshes that people ask for, so nobody can keep GitHub busy.
/// The daily refresh is not held to it.
pub const MANUAL_REFRESH_COOLDOWN: Duration = Duration::from_secs(300);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
/// GitHub's API turns away a request that does not say who sends it.
const USER_AGENT: &str = "po-box-server";
const GITHUB_JSON: &str = "application/vnd.github+json";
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
    #[error("GitHub's list of the repository's files could not be read: {0}")]
    Tree(#[from] serde_json::Error),
    #[error("GitHub's list of the repository's files is too large to read")]
    TreeTooLarge,
    #[error("a request for a source file did not finish")]
    Interrupted,
}

/// How a refresh of one product ended, when it did not fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refresh {
    /// The product has no repository to read.
    NoSource,
    /// None of the listed files exist and there is no code map; whatever was there before is kept.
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

/// What a host answered with: at most the limit it was asked for.
struct Body {
    bytes: Vec<u8>,
    /// Whether the answer was longer than the limit.
    cut: bool,
}

/// One GitHub host and how to ask it for things. Cheap to clone, so a fetch can be handed to a
/// task of its own.
#[derive(Debug, Clone)]
struct Host {
    http: Client,
    base_url: Url,
    /// The media type to ask for, for a host that serves more than one.
    accept: Option<&'static str>,
}

impl Host {
    /// The body at `segments` of the host's address, read up to `limit` bytes. `None` when the host
    /// has nothing there (a `404`).
    ///
    /// The address is built from segments, which are percent-encoded, and never by joining text: a
    /// file name from a repository can hold a `?` or a `#`.
    async fn get(
        &self,
        segments: &[&str],
        query: &[(&str, &str)],
        limit: usize,
    ) -> Result<Option<Body>, ContextError> {
        let address = segments.join("/");
        let mut url = self.base_url.clone();
        url.path_segments_mut()
            .map_err(|()| ContextError::Address(address.clone()))?
            .pop_if_empty()
            .extend(segments);
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        let mut request = self.http.get(url);
        if let Some(accept) = self.accept {
            request = request.header(ACCEPT, accept);
        }
        let mut response = request.send().await?;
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
        let mut cut = false;
        while let Some(chunk) = response.chunk().await? {
            let room = limit - bytes.len();
            if chunk.len() > room {
                bytes.extend_from_slice(&chunk[..room]);
                cut = true;
                break;
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(Some(Body { bytes, cut }))
    }

    /// One file of a repository's default branch: `None` when the repository has no such file.
    async fn file(&self, repo: &str, path: &str) -> Result<Option<String>, ContextError> {
        let segments: Vec<&str> = repo
            .split('/')
            .chain(["HEAD"])
            .chain(path.split('/'))
            .collect();
        let body = self.get(&segments, &[], MAX_FILE_BYTES).await?;
        Ok(body.map(|body| String::from_utf8_lossy(&body.bytes).into_owned()))
    }

    /// The list of every file in a repository's default branch.
    async fn tree(&self, repo: &str) -> Result<Option<Tree>, ContextError> {
        let segments: Vec<&str> = std::iter::once("repos")
            .chain(repo.split('/'))
            .chain(["git", "trees", "HEAD"])
            .collect();
        let Some(body) = self
            .get(&segments, &[("recursive", "1")], MAX_TREE_BYTES)
            .await?
        else {
            return Ok(None);
        };
        if body.cut {
            return Err(ContextError::TreeTooLarge);
        }
        Ok(Some(serde_json::from_slice(&body.bytes)?))
    }
}

#[derive(Debug)]
pub struct ProductContext {
    /// Serves a file's text.
    raw: Host,
    /// Lists a repository's files.
    api: Host,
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

/// Cuts `text` to `max` characters, the note that it was cut included, saying so when it had to.
fn cap(text: String, max: usize) -> String {
    if text.chars().count() <= max {
        return text;
    }
    let keep = max.saturating_sub(CUT_OFF_NOTE.chars().count());
    let end = text
        .char_indices()
        .nth(keep)
        .map_or(text.len(), |(end, _)| end);
    format!("{}{CUT_OFF_NOTE}", &text[..end])
}

/// The listed files and the code map as one text within [`MAX_CONTEXT_CHARS`]. The files give way
/// to the map's share when there is a map, so a long README cannot push it out.
fn assemble(sections: &[String], code_map: Option<&str>) -> String {
    let files_budget = if code_map.is_some() {
        MAX_CONTEXT_CHARS - CODE_MAP_CHARS - SECTION_SEPARATOR.len()
    } else {
        MAX_CONTEXT_CHARS
    };
    let files = (!sections.is_empty()).then(|| cap(sections.join(SECTION_SEPARATOR), files_budget));
    [files.as_deref(), code_map]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(SECTION_SEPARATOR)
}

impl ProductContext {
    /// # Errors
    ///
    /// When the HTTP client cannot be built.
    pub fn new(config: &ContextConfig) -> reqwest::Result<Self> {
        let http = Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()?;
        Ok(Self {
            raw: Host {
                http: http.clone(),
                base_url: config.base_url.clone(),
                accept: None,
            },
            api: Host {
                http,
                base_url: config.api_base_url.clone(),
                accept: Some(GITHUB_JSON),
            },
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

    /// The outline of each of the tree's source files, in path order. A file the repository no
    /// longer has (it changed between the list and the fetch) is left out.
    async fn outlines(
        &self,
        repo: &str,
        tree: &Tree,
    ) -> Result<Vec<(String, Outline)>, ContextError> {
        let files = codemap::source_files(tree);
        let mut outlines = Vec::with_capacity(files.len());
        for batch in files.chunks(FETCH_CONCURRENCY) {
            let mut fetches = JoinSet::new();
            for entry in batch {
                let raw = self.raw.clone();
                let repo = repo.to_owned();
                let path = entry.path.clone();
                fetches.spawn(async move {
                    let text = raw.file(&repo, &path).await;
                    (path, text)
                });
            }
            while let Some(joined) = fetches.join_next().await {
                let (path, text) = joined.map_err(|_| ContextError::Interrupted)?;
                if let Some(text) = text? {
                    let outline = codemap::outline(&path, &text);
                    outlines.push((path, outline));
                }
            }
        }
        // Tasks finish in any order; the text must not depend on it, or every refresh would look
        // like a change.
        outlines.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(outlines)
    }

    /// The map of a repository's source code. `None` when GitHub has no file list for it or there
    /// is nothing in it worth mapping.
    async fn code_map(&self, repo: &str) -> Result<Option<String>, ContextError> {
        let Some(tree) = self.api.tree(repo).await? else {
            return Ok(None);
        };
        let mut manifests = Vec::new();
        for path in codemap::manifest_paths(&tree) {
            if let Some(text) = self.raw.file(repo, path).await?
                && let Some(summary) = codemap::manifest_summary(path, &text)
            {
                manifests.push((path.to_owned(), summary));
            }
        }
        let outlines = self.outlines(repo, &tree).await?;
        Ok(codemap::render(
            &manifests,
            &tree,
            &outlines,
            CODE_MAP_CHARS,
        ))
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
            if let Some(text) = self.raw.file(&source.repo, path).await? {
                sections.push(format!("## {path}\n\n{}", text.trim()));
            }
        }
        let code_map = if source.code_map {
            self.code_map(&source.repo).await?
        } else {
            None
        };
        if sections.is_empty() && code_map.is_none() {
            return Ok(Refresh::NothingFound);
        }
        let text = assemble(&sections, code_map.as_deref());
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
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}},
        {"id": "c", "name": "C", "description": "d",
         "context": {"repo": "o/c", "paths": ["README.md"], "code_map": true},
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

    /// One mock stands in for both GitHub hosts.
    fn context(base_url: &Url, dir: &Path) -> ProductContext {
        ProductContext::new(&ContextConfig {
            base_url: base_url.clone(),
            api_base_url: base_url.clone(),
            dir: dir.to_path_buf(),
            refresh_interval: Duration::from_secs(1),
        })
        .unwrap()
    }

    /// A small repository: a README, a manifest, one source file, and things a map leaves out.
    fn put_repository_c(mock: &Mock) {
        mock.put("o/c/README.md", "# C");
        mock.put(
            "o/c/pyproject.toml",
            "[project]\nname = \"c\"\ndescription = \"Does c\"\n",
        );
        mock.put(
            "o/c/src/c/core.py",
            "\"\"\"Does the core work.\"\"\"\n\ndef run():\n    pass\n",
        );
        mock.put("o/c/tests/test_core.py", "def test_run():\n    pass\n");
        mock.put("o/c/docs/notes.md", "not source");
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
        // No code map was asked for, so GitHub's file list is never requested.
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
        assert_eq!(text.chars().count(), MAX_CONTEXT_CHARS);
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
        let cut = cap(text, MAX_CONTEXT_CHARS);
        assert_eq!(cut.chars().count(), MAX_CONTEXT_CHARS);
        assert!(cut.starts_with(&"é".repeat(100)));
        assert!(cut.ends_with(CUT_OFF_NOTE));
    }

    #[test]
    fn text_within_the_limit_is_left_alone() {
        assert_eq!(cap("short".to_owned(), 5), "short");
    }

    #[tokio::test]
    async fn a_product_with_a_code_map_gets_it_after_the_files_and_without_tests_or_docs() {
        let (url, mock) = github().await;
        put_repository_c(&mock);
        let context = context(&url, &fresh_dir());
        let catalog = catalog();

        let outcome = context.refresh(catalog.get("c").unwrap()).await.unwrap();

        assert_eq!(outcome, Refresh::Done { changed: true });
        let text = context.get("c").unwrap();
        assert!(
            text.starts_with("## README.md\n\n# C\n\n## Code map"),
            "{text}"
        );
        assert!(text.contains("- pyproject.toml: name: c; description: Does c"));
        assert!(text.contains("- src/c/core.py: Does the core work. Defines run."));
        assert!(!text.contains("test_core"));
        assert!(!text.contains("notes"));
        // The file list once, then only the manifest and the source file: the test and the
        // document are never fetched.
        assert_eq!(
            mock.requests(),
            [
                "o/c/README.md",
                "tree:o/c",
                "o/c/pyproject.toml",
                "o/c/src/c/core.py"
            ]
        );
    }

    #[tokio::test]
    async fn refreshing_a_code_map_twice_is_not_a_change() {
        let (url, mock) = github().await;
        put_repository_c(&mock);
        for n in 0..30 {
            mock.put(
                &format!("o/c/src/p{n}/mod.py"),
                &format!("\"\"\"Part {n}.\"\"\"\n"),
            );
        }
        let context = context(&url, &fresh_dir());
        let catalog = catalog();
        let product = catalog.get("c").unwrap();

        context.refresh(product).await.unwrap();

        // Source files are fetched in parallel and finish in any order; the text must not show it.
        for _ in 0..5 {
            assert_eq!(
                context.refresh(product).await.unwrap(),
                Refresh::Done { changed: false }
            );
        }
    }

    #[tokio::test]
    async fn a_failed_file_list_keeps_all_the_text_held_before_not_half_of_it() {
        let (url, mock) = github().await;
        put_repository_c(&mock);
        let context = context(&url, &fresh_dir());
        let catalog = catalog();
        let product = catalog.get("c").unwrap();
        context.refresh(product).await.unwrap();
        let before = context.get("c").unwrap();

        // The README changes, but GitHub turns the file list away (its rate limit, say).
        mock.put("o/c/README.md", "# A different README");
        mock.fail_next_tree(403);
        let error = context.refresh(product).await.unwrap_err();

        assert!(matches!(error, ContextError::Status { status: 403, .. }));
        assert_eq!(context.get("c").unwrap(), before);
    }

    #[tokio::test]
    async fn the_code_map_keeps_its_share_when_the_readme_is_huge_and_the_total_stays_in_bounds() {
        let (url, mock) = github().await;
        put_repository_c(&mock);
        mock.put("o/c/README.md", &"x".repeat(MAX_CONTEXT_CHARS * 2));
        for n in 0..200 {
            mock.put(
                &format!("o/c/src/pkg{n:03}/mod.py"),
                &format!("\"\"\"{}\"\"\"\n", "y".repeat(300)),
            );
        }
        let context = context(&url, &fresh_dir());
        let catalog = catalog();

        context.refresh(catalog.get("c").unwrap()).await.unwrap();

        let text = context.get("c").unwrap();
        assert!(text.chars().count() <= MAX_CONTEXT_CHARS);
        assert!(text.contains(CUT_OFF_NOTE), "the README was cut");
        assert!(text.contains("## Code map"), "the map still has room");
        let sources_fetched = mock
            .requests()
            .iter()
            .filter(|request| request.contains("/src/"))
            .count();
        assert!(
            sources_fetched <= codemap::MAX_SOURCE_FILES,
            "{sources_fetched} source files were fetched"
        );
    }

    #[tokio::test]
    async fn a_repository_whose_file_list_cannot_be_read_fails_without_touching_the_text() {
        let (url, mock) = github().await;
        put_repository_c(&mock);
        let context = context(&url, &fresh_dir());
        let catalog = catalog();

        mock.fail_next_tree(500);
        let error = context
            .refresh(catalog.get("c").unwrap())
            .await
            .unwrap_err();

        assert!(matches!(error, ContextError::Status { status: 500, .. }));
        assert!(context.get("c").is_none());
    }
}
