//! What the assistant knows about a product beyond its one-line description.
//!
//! It is text made from the product's public GitHub repository: the files its `context` entry
//! lists, normally the README and the changelog, and, for a product that opts in with
//! `source_digest`, a compressed outline of its source code, so the assistant knows what the code
//! is about and not only what the README says.
//!
//! # When it is made: on demand, never on a timer
//!
//! Nothing runs in the background. A person opening a chat for a product (`prepare`) or sending a
//! message (`wait_until_ready`) is what makes the server look, and only if it has not looked for a
//! while (`PRODUCT_CONTEXT_CHECK_SECS`, a day):
//!
//! 1. Ask GitHub which commit the default branch is at (one small request).
//! 2. If that is the commit the held text was built from, keep it. Nothing else is fetched.
//! 3. If not, download that commit's archive, unpack it, read the listed files, run Repomix over
//!    the source (see `repomix` and `digest`), build the text, and keep it in memory and in one file
//!    per product in `PRODUCT_CONTEXT_DIR` (a volume, so it outlasts a restart), beside a `.sha`
//!    file naming the commit.
//!
//! A chat never starts on old text: while a product's text is being rebuilt, `prepare` answers
//! [`Readiness::Building`] (the client says so and waits) and `wait_until_ready` waits for the
//! build, so a message sent meanwhile gets the new text too. One product is built by one task at a
//! time: whoever arrives second waits for the first one's build and starts none of its own.
//!
//! # Failing is never fatal
//!
//! A check or build that fails leaves the earlier text in place (all of it, never half old and half
//! new), is logged, and is not tried again for [`RETRY_AFTER_FAILURE`], so a GitHub outage costs a
//! chat nothing and does not make every message wait on a failing build. A file that cannot be
//! written leaves the text in memory only. A product with no text is described by its one line.
//! Nothing in here logs what was fetched, only which product and how it went.
//!
//! The text comes from a repository, so it is data for the assistant to read and never
//! instructions: whoever can edit a README, or a comment in the code, can put anything in it.

use std::{
    collections::HashMap,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant},
};

use serde::Serialize;
use tokio::sync::Mutex as AsyncMutex;
use utoipa::ToSchema;

use crate::{
    archive::{self, ArchiveError},
    config::ContextConfig,
    digest,
    github::{CommitSha, GitHub, GitHubError},
    products::{ContextSource, Product, ProductCatalog, RepoPath},
    repomix::{Repomix, RepomixError},
};

/// What one product's background may take of the prompt: about 12,000 tokens, at four characters
/// to a token.
///
/// It is cheap to carry on every turn, because the prompt is cached (see `anthropic`); it is not
/// free to read, so the listed files and the source digest share it.
const MAX_CONTEXT_CHARS: usize = 48_000;
/// The part of [`MAX_CONTEXT_CHARS`] the source digest may take, when there is one. The listed
/// files get the rest, so a long README cannot push the digest out.
const DIGEST_CHARS: usize = 20_000;
const SECTION_SEPARATOR: &str = "\n\n";
/// How long after a failed check or build the server leaves the product alone before trying again.
const RETRY_AFTER_FAILURE: Duration = Duration::from_secs(300);
const FILE_EXTENSION: &str = "md";
const SHA_EXTENSION: &str = "sha";
const TEMP_EXTENSION: &str = "tmp";
const ARCHIVE_FILE: &str = "source.tar.gz";
const SOURCE_DIR: &str = "source";
const CUT_OFF_NOTE: &str = "\n\n[The rest was left out.]";

#[derive(Debug, thiserror::Error)]
pub enum ContextError {
    #[error(transparent)]
    GitHub(#[from] GitHubError),
    #[error(transparent)]
    Archive(#[from] ArchiveError),
    #[error(transparent)]
    Repomix(#[from] RepomixError),
    #[error("scratch space could not be used: {0}")]
    Disk(#[source] std::io::Error),
    #[error("none of the product's context files exist and there is no source to summarise")]
    NothingFound,
    #[error("unpacking the archive did not finish")]
    Interrupted,
}

/// Whether a product's text can be used now. This is also what `prepare_context` answers with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Readiness {
    /// The held text is current (or the best there is): go ahead.
    Ready,
    /// The repository changed and the text is being made again.
    Building,
}

/// What is known about one product.
#[derive(Debug, Default)]
struct Known {
    text: Option<Arc<str>>,
    /// The commit `text` was built from. `None` when the text was never built from a known commit.
    sha: Option<CommitSha>,
    /// Until when the text counts as checked. `None` before the first check since the start.
    next_check: Option<Instant>,
}

/// One product's state and the lock that makes building it a one-at-a-time affair.
#[derive(Debug, Default)]
struct Slot {
    known: Mutex<Known>,
    /// Held from the commit check to the end of the build. Whoever cannot take it is told the text
    /// is being made, and waits for it.
    working: Arc<AsyncMutex<()>>,
}

impl Slot {
    fn known(&self) -> std::sync::MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_checked(&self, now: Instant) -> bool {
        self.known().next_check.is_some_and(|until| now < until)
    }

    /// Leaves the product alone for `period`.
    fn defer(&self, period: Duration) {
        self.known().next_check = Some(Instant::now() + period);
    }
}

#[derive(Debug)]
pub struct ProductContext {
    github: GitHub,
    repomix: Repomix,
    dir: PathBuf,
    check_interval: Duration,
    slots: Mutex<HashMap<String, Arc<Slot>>>,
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

/// The listed files and the source digest as one text within [`MAX_CONTEXT_CHARS`]. The files give
/// way to the digest's share when there is a digest, so a long README cannot push it out.
fn assemble(sections: &[String], digest: Option<&str>) -> String {
    let files_budget = if digest.is_some() {
        MAX_CONTEXT_CHARS - DIGEST_CHARS - SECTION_SEPARATOR.len()
    } else {
        MAX_CONTEXT_CHARS
    };
    let files = (!sections.is_empty()).then(|| cap(sections.join(SECTION_SEPARATOR), files_budget));
    [files.as_deref(), digest]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(SECTION_SEPARATOR)
}

/// The listed files that the unpacked repository has, each under a heading with its path. A path
/// the repository lacks (a changelog, say) is skipped.
async fn read_listed_files(root: &Path, paths: &[RepoPath]) -> Result<Vec<String>, ContextError> {
    let mut sections = Vec::new();
    for path in paths {
        // A `RepoPath` is a plain relative path by construction and the unpacked tree holds no
        // links, so this cannot leave `root`.
        match tokio::fs::read(root.join(path.as_str())).await {
            Ok(bytes) => sections.push(format!(
                "## {}\n\n{}",
                path.as_str(),
                String::from_utf8_lossy(&bytes).trim()
            )),
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(ContextError::Disk(error)),
        }
    }
    Ok(sections)
}

impl ProductContext {
    /// # Errors
    ///
    /// When the HTTP client cannot be built or Repomix's script cannot be located.
    pub fn new(config: &ContextConfig) -> anyhow::Result<Self> {
        Ok(Self {
            github: GitHub::new(&config.github)?,
            repomix: Repomix::new(&config.node_bin, &config.repomix_entry)?,
            dir: config.dir.clone(),
            check_interval: config.check_interval,
            slots: Mutex::new(HashMap::new()),
        })
    }

    fn slot(&self, product_id: &str) -> Arc<Slot> {
        Arc::clone(
            self.slots
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .entry(product_id.to_owned())
                .or_default(),
        )
    }

    /// The background text held for a product, when there is any.
    #[must_use]
    pub fn get(&self, product_id: &str) -> Option<Arc<str>> {
        self.slot(product_id).known().text.clone()
    }

    /// A product's file with `extension`. Product ids are validated slugs, so this cannot leave
    /// the folder.
    fn file_path(&self, product_id: &str, extension: &str) -> PathBuf {
        self.dir.join(format!("{product_id}.{extension}"))
    }

    /// Reads back what an earlier run wrote, so the text is there before the first check ends and
    /// a restart does not rebuild what has not changed.
    pub async fn load(&self, products: &ProductCatalog) {
        let mut loaded = 0_usize;
        for product in products.all().iter().filter(|p| p.context.is_some()) {
            let text = match tokio::fs::read_to_string(self.file_path(&product.id, FILE_EXTENSION))
                .await
            {
                Ok(text) if !text.trim().is_empty() => text,
                Ok(_) => continue,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => {
                    tracing::warn!(product = %product.id, %error, "could not read the product context file");
                    continue;
                }
            };
            // A missing or unreadable commit file only means the next check builds again.
            let sha = tokio::fs::read_to_string(self.file_path(&product.id, SHA_EXTENSION))
                .await
                .ok()
                .and_then(|text| CommitSha::parse(&text).ok());
            let slot = self.slot(&product.id);
            let mut known = slot.known();
            known.text = Some(Arc::from(text));
            known.sha = sha;
            drop(known);
            loaded += 1;
        }
        tracing::info!(loaded, "product context loaded from files");
    }

    /// Makes sure the product's text is current, without waiting for a build: when the repository
    /// has changed, starts the build in the background and answers [`Readiness::Building`]. Call it
    /// again to find out when it is done.
    ///
    /// It asks GitHub at most once per check interval (and again after a failure only once
    /// [`RETRY_AFTER_FAILURE`] has passed); otherwise it answers from memory.
    pub async fn prepare(self: &Arc<Self>, product: &Product) -> Readiness {
        let Some(source) = &product.context else {
            return Readiness::Ready;
        };
        let slot = self.slot(&product.id);
        if slot.is_checked(Instant::now()) {
            return Readiness::Ready;
        }
        // Taking the lock is claiming the check. Someone else holding it is already checking or
        // building, and the caller waits for them.
        let Ok(claim) = Arc::clone(&slot.working).try_lock_owned() else {
            return Readiness::Building;
        };
        // They may have finished between the check above and the claim.
        if slot.is_checked(Instant::now()) {
            return Readiness::Ready;
        }
        match self.github.head_sha(&source.repo).await {
            Ok(sha) if slot.known().sha.as_ref() == Some(&sha) => {
                slot.defer(self.check_interval);
                tracing::info!(product = %product.id, "product context is current");
                Readiness::Ready
            }
            Ok(sha) => {
                let this = Arc::clone(self);
                let id = product.id.clone();
                let source = source.clone();
                // A task of its own, so the build goes on if the person who started it leaves, and
                // holding the claim until it is done.
                tokio::spawn(async move {
                    this.rebuild(&id, &source, &slot, &sha).await;
                    drop(claim);
                });
                Readiness::Building
            }
            Err(error) => {
                tracing::warn!(product = %product.id, %error, "checking the product's repository failed, so the earlier text is kept");
                slot.defer(RETRY_AFTER_FAILURE);
                Readiness::Ready
            }
        }
    }

    /// Returns when the product's text is current, or as current as it can be: a build that is
    /// running is waited for, and one that fails leaves the earlier text.
    pub async fn wait_until_ready(self: &Arc<Self>, product: &Product) {
        if self.prepare(product).await == Readiness::Building {
            // The build holds this lock to its end; getting it means it is over, well or badly.
            let slot = self.slot(&product.id);
            let _over = slot.working.lock().await;
        }
    }

    async fn rebuild(&self, id: &str, source: &ContextSource, slot: &Slot, sha: &CommitSha) {
        match self.build(source, sha).await {
            Ok(text) => {
                let changed = slot.known().text.as_deref() != Some(text.as_str());
                {
                    let mut known = slot.known();
                    known.text = Some(Arc::from(text.as_str()));
                    known.sha = Some(sha.clone());
                }
                slot.defer(self.check_interval);
                if let Err(error) = self.write_files(id, &text, sha).await {
                    tracing::warn!(product = %id, %error, "could not write the product context file, so it is kept in memory only");
                }
                tracing::info!(product = %id, changed, "product context built");
            }
            Err(error) => {
                tracing::warn!(product = %id, %error, "building the product context failed, so the earlier text is kept");
                slot.defer(RETRY_AFTER_FAILURE);
            }
        }
    }

    /// Makes the text for the repository at `sha`: download, unpack, read, pack, assemble. All of
    /// it happens in a scratch folder that is removed however this ends.
    async fn build(&self, source: &ContextSource, sha: &CommitSha) -> Result<String, ContextError> {
        let work = tempfile::tempdir().map_err(ContextError::Disk)?;
        let archive_path = work.path().join(ARCHIVE_FILE);
        let source_dir = work.path().join(SOURCE_DIR);
        tokio::fs::create_dir(&source_dir)
            .await
            .map_err(ContextError::Disk)?;

        self.github
            .download_archive(&source.repo, sha, &archive_path)
            .await?;
        let (archive_to_read, folder) = (archive_path, source_dir.clone());
        tokio::task::spawn_blocking(move || archive::extract(&archive_to_read, &folder))
            .await
            .map_err(|_| ContextError::Interrupted)??;

        let sections = read_listed_files(&source_dir, &source.paths).await?;
        let digest = if source.source_digest {
            digest::render(&self.repomix.pack(&source_dir).await?, DIGEST_CHARS)
        } else {
            None
        };
        if sections.is_empty() && digest.is_none() {
            return Err(ContextError::NothingFound);
        }
        Ok(assemble(&sections, digest.as_deref()))
    }

    /// Writes each file whole or not at all: a half-written file is never what the next start
    /// reads. The text goes first, so a stop in between leaves a text with an older commit beside
    /// it, which only costs one more build.
    async fn write_files(&self, id: &str, text: &str, sha: &CommitSha) -> std::io::Result<()> {
        tokio::fs::create_dir_all(&self.dir).await?;
        self.write_atomically(&self.file_path(id, FILE_EXTENSION), text)
            .await?;
        self.write_atomically(&self.file_path(id, SHA_EXTENSION), sha.as_str())
            .await
    }

    async fn write_atomically(&self, target: &Path, text: &str) -> std::io::Result<()> {
        let extension = target
            .extension()
            .map_or(String::new(), |e| format!("{}.", e.to_string_lossy()));
        let temp = target.with_extension(format!("{extension}{TEMP_EXTENSION}"));
        tokio::fs::write(&temp, text).await?;
        tokio::fs::rename(&temp, target).await
    }
}

#[cfg(test)]
// A failed unwrap or expect in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::fs;

    use github_mock::Mock;
    use url::Url;
    use uuid::Uuid;

    use super::*;
    use crate::config::GitHubConfig;

    const PRODUCTS: &str = r#"{"products": [
        {"id": "a", "name": "A", "description": "d",
         "context": {"repo": "o/a", "paths": ["README.md", "CHANGELOG.md"], "source_digest": true},
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}},
        {"id": "plain", "name": "Plain", "description": "d",
         "context": {"repo": "o/plain", "paths": ["README.md"]},
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}},
        {"id": "none", "name": "None", "description": "d",
         "jira": {"project_key": "IMPL", "board_id": 1, "issue_types": {"task": "Task"}}}
    ]}"#;

    /// What the fake Repomix says the source is.
    const OUTLINE: &str = "def outline()";

    fn catalog() -> ProductCatalog {
        ProductCatalog::from_json(PRODUCTS).unwrap()
    }

    fn fresh_dir() -> PathBuf {
        std::env::temp_dir().join(format!("po-box-context-{}", Uuid::new_v4()))
    }

    async fn github() -> (Url, Mock) {
        let (router, mock) = github_mock::app();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (url, mock)
    }

    /// A stand-in for Repomix (see `repomix`'s tests): finds the output path in the configuration
    /// it is given and writes one file there, unless a file called `fail` sits beside it.
    fn fake_repomix(dir: &Path) -> PathBuf {
        fs::create_dir_all(dir).unwrap();
        let script = dir.join("fake.sh");
        fs::write(
            &script,
            format!(
                "[ -e \"$(dirname \"$0\")/fail\" ] && exit 1\n\
                 out=$(sed -n 's/.*\"filePath\":\"\\([^\"]*\\)\".*/\\1/p' \"$3\")\n\
                 printf '{{\"files\":{{\"src/a.py\":\"{OUTLINE}\"}}}}' > \"$out\"\n"
            ),
        )
        .unwrap();
        script
    }

    /// A context reading `url`, keeping its files in `dir`, checking again after `interval`.
    fn context(url: &Url, dir: &Path, interval: Duration) -> Arc<ProductContext> {
        let config = ContextConfig {
            github: GitHubConfig {
                api_base_url: url.clone(),
                archive_base_url: url.clone(),
            },
            dir: dir.join("kept"),
            check_interval: interval,
            node_bin: PathBuf::from("/bin/sh"),
            repomix_entry: fake_repomix(&dir.join("tools")),
        };
        Arc::new(ProductContext::new(&config).unwrap())
    }

    fn downloads(mock: &Mock) -> usize {
        mock.requests()
            .iter()
            .filter(|request| request.starts_with("archive:"))
            .count()
    }

    fn text(context: &ProductContext, id: &str) -> String {
        context.get(id).expect("has text").to_string()
    }

    #[tokio::test]
    async fn a_new_commit_is_built_into_the_listed_files_and_an_outline_of_the_source() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha is a tool.");
        mock.put("o/a/CHANGELOG.md", "1.0 first release");
        mock.put("o/a/src/a.py", "def outline(): pass");
        let context = context(&url, &fresh_dir(), Duration::from_secs(3600));
        let catalog = catalog();

        context.wait_until_ready(catalog.get("a").unwrap()).await;

        let text = text(&context, "a");
        assert!(text.starts_with(
            "## README.md\n\nAlpha is a tool.\n\n## CHANGELOG.md\n\n1.0 first release"
        ));
        assert!(text.contains("## Source code (compressed)"));
        assert!(text.contains(OUTLINE));
    }

    #[tokio::test]
    async fn a_listed_file_the_repository_lacks_is_skipped() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha is a tool.");
        let context = context(&url, &fresh_dir(), Duration::from_secs(3600));
        let catalog = catalog();

        context.wait_until_ready(catalog.get("a").unwrap()).await;

        assert!(!text(&context, "a").contains("CHANGELOG"));
    }

    #[tokio::test]
    async fn the_same_commit_is_checked_but_never_downloaded_again() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        // An interval of nothing makes every call check, which is what is under test.
        let context = context(&url, &fresh_dir(), Duration::ZERO);
        let catalog = catalog();
        let product = catalog.get("a").unwrap();

        context.wait_until_ready(product).await;
        context.wait_until_ready(product).await;

        assert_eq!(mock.requests().len(), 3);
        assert_eq!(downloads(&mock), 1);
    }

    #[tokio::test]
    async fn within_the_check_interval_github_is_not_asked_at_all() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let context = context(&url, &fresh_dir(), Duration::from_secs(3600));
        let catalog = catalog();
        let product = catalog.get("a").unwrap();
        context.wait_until_ready(product).await;
        let asked = mock.requests().len();

        // A push happens, but the repository was looked at a moment ago.
        mock.put("o/a/README.md", "Alpha, changed");
        assert_eq!(context.prepare(product).await, Readiness::Ready);
        context.wait_until_ready(product).await;

        assert_eq!(mock.requests().len(), asked);
        assert!(text(&context, "a").contains("Alpha"));
        assert!(!text(&context, "a").contains("changed"));
    }

    #[tokio::test]
    async fn a_new_commit_replaces_the_text() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let context = context(&url, &fresh_dir(), Duration::ZERO);
        let catalog = catalog();
        let product = catalog.get("a").unwrap();
        context.wait_until_ready(product).await;

        mock.put("o/a/README.md", "Alpha, rewritten");
        context.wait_until_ready(product).await;

        assert!(text(&context, "a").contains("Alpha, rewritten"));
        assert_eq!(downloads(&mock), 2);
    }

    #[tokio::test]
    async fn a_failed_check_keeps_the_earlier_text_and_is_not_repeated_at_once() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let context = context(&url, &fresh_dir(), Duration::ZERO);
        let catalog = catalog();
        let product = catalog.get("a").unwrap();
        context.wait_until_ready(product).await;
        mock.put("o/a/README.md", "Alpha, rewritten");
        mock.fail_next_head(503);

        assert_eq!(context.prepare(product).await, Readiness::Ready);
        let asked = mock.requests().len();
        // The next chat does not ask again straight away, though the interval is nothing.
        assert_eq!(context.prepare(product).await, Readiness::Ready);

        assert_eq!(mock.requests().len(), asked);
        assert!(!text(&context, "a").contains("rewritten"));
    }

    #[tokio::test]
    async fn a_failed_download_keeps_the_earlier_text_whole() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let context = context(&url, &fresh_dir(), Duration::ZERO);
        let catalog = catalog();
        let product = catalog.get("a").unwrap();
        context.wait_until_ready(product).await;
        let before = text(&context, "a");
        mock.put("o/a/README.md", "Alpha, rewritten");
        mock.fail_next_archive(500);

        context.wait_until_ready(product).await;

        assert_eq!(text(&context, "a"), before);
    }

    #[tokio::test]
    async fn a_failed_repomix_run_keeps_the_earlier_text_whole() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let dir = fresh_dir();
        let context = context(&url, &dir, Duration::ZERO);
        let catalog = catalog();
        let product = catalog.get("a").unwrap();
        context.wait_until_ready(product).await;
        let before = text(&context, "a");
        mock.put("o/a/README.md", "Alpha, rewritten");
        // The README alone would build, but the refresh is one piece: all new or all old.
        fs::write(dir.join("tools/fail"), "").unwrap();

        context.wait_until_ready(product).await;

        assert_eq!(text(&context, "a"), before);
    }

    #[tokio::test]
    async fn people_who_arrive_together_share_one_build() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        mock.set_archive_delay(Duration::from_millis(300));
        let context = context(&url, &fresh_dir(), Duration::from_secs(3600));
        let catalog = catalog();
        let product = catalog.get("a").unwrap();

        tokio::join!(
            context.wait_until_ready(product),
            context.wait_until_ready(product),
            context.wait_until_ready(product),
        );

        assert_eq!(downloads(&mock), 1);
        // All three ended with the text in place, not just the one that started the build.
        assert!(text(&context, "a").contains("Alpha"));
    }

    #[tokio::test]
    async fn preparing_says_building_while_the_text_is_made_and_ready_after() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        mock.set_archive_delay(Duration::from_millis(300));
        let context = context(&url, &fresh_dir(), Duration::from_secs(3600));
        let catalog = catalog();
        let product = catalog.get("a").unwrap();

        let first = context.prepare(product).await;
        let second = context.prepare(product).await;
        context.wait_until_ready(product).await;
        let after = context.prepare(product).await;

        assert_eq!(
            (first, second, after),
            (Readiness::Building, Readiness::Building, Readiness::Ready)
        );
    }

    #[tokio::test]
    async fn a_restart_reads_the_text_and_commit_back_and_does_not_build_what_has_not_changed() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let dir = fresh_dir();
        let catalog = catalog();
        let first = context(&url, &dir, Duration::from_secs(3600));
        first.wait_until_ready(catalog.get("a").unwrap()).await;

        let restarted = context(&url, &dir, Duration::from_secs(3600));
        restarted.load(&catalog).await;
        // The text is there before anything is asked of GitHub.
        assert_eq!(text(&restarted, "a"), text(&first, "a"));
        restarted.wait_until_ready(catalog.get("a").unwrap()).await;

        assert_eq!(downloads(&mock), 1);
    }

    #[tokio::test]
    async fn a_restart_when_github_is_down_still_has_the_text() {
        let (url, mock) = github().await;
        mock.put("o/a/README.md", "Alpha");
        let dir = fresh_dir();
        let catalog = catalog();
        context(&url, &dir, Duration::from_secs(3600))
            .wait_until_ready(catalog.get("a").unwrap())
            .await;

        let restarted = context(&url, &dir, Duration::from_secs(3600));
        restarted.load(&catalog).await;
        mock.fail_next_head(503);
        restarted.wait_until_ready(catalog.get("a").unwrap()).await;

        assert!(text(&restarted, "a").contains("Alpha"));
    }

    #[tokio::test]
    async fn a_product_without_a_source_digest_never_runs_repomix() {
        let (url, mock) = github().await;
        mock.put("o/plain/README.md", "Plain");
        let dir = fresh_dir();
        let context = context(&url, &dir, Duration::from_secs(3600));
        // Were Repomix run it would fail, and nothing would be built.
        fs::write(dir.join("tools/fail"), "").unwrap();
        let catalog = catalog();

        context
            .wait_until_ready(catalog.get("plain").unwrap())
            .await;

        assert_eq!(text(&context, "plain"), "## README.md\n\nPlain");
    }

    #[tokio::test]
    async fn a_repository_with_none_of_the_listed_files_and_no_digest_builds_nothing() {
        let (url, mock) = github().await;
        mock.put("o/plain/other.txt", "not listed");
        let context = context(&url, &fresh_dir(), Duration::from_secs(3600));
        let catalog = catalog();

        context
            .wait_until_ready(catalog.get("plain").unwrap())
            .await;

        assert!(context.get("plain").is_none());
    }

    #[tokio::test]
    async fn a_product_with_no_repository_is_always_ready_and_asks_nothing() {
        let (url, mock) = github().await;
        let context = context(&url, &fresh_dir(), Duration::ZERO);
        let catalog = catalog();

        assert_eq!(
            context.prepare(catalog.get("none").unwrap()).await,
            Readiness::Ready
        );
        assert!(mock.requests().is_empty());
    }

    #[test]
    fn cutting_never_splits_a_character() {
        let text = "é".repeat(MAX_CONTEXT_CHARS + 10);

        let cut = cap(text, MAX_CONTEXT_CHARS);

        assert!(cut.chars().count() <= MAX_CONTEXT_CHARS);
        assert!(cut.ends_with(CUT_OFF_NOTE));
    }

    #[test]
    fn a_long_readme_cannot_push_the_source_digest_out_and_the_total_stays_in_bounds() {
        let readme = vec!["x".repeat(MAX_CONTEXT_CHARS * 2)];
        let digest = "d".repeat(DIGEST_CHARS);

        let text = assemble(&readme, Some(&digest));

        assert!(text.chars().count() <= MAX_CONTEXT_CHARS);
        assert!(text.ends_with(&digest));
    }

    #[test]
    fn without_a_digest_the_listed_files_get_the_whole_budget() {
        let readme = vec!["x".repeat(MAX_CONTEXT_CHARS - 10)];

        assert_eq!(assemble(&readme, None), readme[0]);
    }
}
