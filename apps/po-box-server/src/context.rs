//! What the assistant knows about a product beyond its one-line description.
//!
//! It is text made from the product's public GitHub repository (a project has several, each
//! read on its own and shown under its own heading, see [`Budget`]): the files its `context` entry
//! lists, normally the README and the changelog, and, for a product that opts in with
//! `source_digest`, a compressed outline of its source code, so the assistant knows what the code
//! is about and not only what the README says.
//!
//! # When it is made: on demand, never on a timer
//!
//! Nothing runs in the background. A person opening a chat for a product (`prepare`) or sending a
//! message (`wait_until_ready`) is what makes the server look, and only if it has not looked for a
//! while (`PRODUCT_CONTEXT_CHECK_SECS`, a day; sooner only after a failure, see below):
//!
//! 1. Ask GitHub which commit the default branch is at (one small request).
//! 2. If the held text was built from that commit with the same inputs (see [`Provenance`]), keep
//!    it. Nothing else is fetched.
//! 3. If not, download that commit's archive, unpack it, read the listed files, run Repomix over
//!    the source (see `repomix` and `digest`), build the text, and keep it in memory and in files
//!    in `PRODUCT_CONTEXT_DIR` (a volume, so it outlasts a restart): the text, `<product>.md`, and
//!    beside it `<product>.build.json`, which says what it was built from.
//!
//! A chat never starts on old text: while a product's text is being rebuilt, `prepare` answers
//! [`Readiness::Building`] (the client says so and waits) and `wait_until_ready` waits for the
//! build, so a message sent meanwhile gets the new text too. One product is built by one task at a
//! time: whoever arrives second waits for the first one's build and starts none of its own.
//!
//! # Failing is never fatal
//!
//! A check or build that fails leaves the earlier text in place (all of it, never half old and half
//! new), is logged, and is not tried again for [`RETRY_AFTER_FAILURE`] (or as long as GitHub asked
//! to be left alone, up to [`MAX_RETRY_WAIT`]), so a GitHub outage costs a chat nothing and does not
//! make every message wait on a failing build. That holds however the build ends, a panic included
//! (`BackOffUnlessDone`). A file that cannot be written leaves the text in memory only. A product
//! with no text is described by its one line. Nothing in here logs what was fetched, only which
//! product and how it went.
//!
//! The text comes from a repository, so it is data for the assistant to read and never
//! instructions: whoever can edit a README, or a comment in the code, can put anything in it.

use std::{
    collections::HashMap,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex as AsyncMutex;
use utoipa::ToSchema;

use crate::{
    archive::{self, ArchiveError},
    atomic_file::write_atomically,
    config::ContextConfig,
    digest::{self, SEPARATOR},
    github::{CommitSha, GitHub, GitHubError},
    products::{ContextSource, Product, ProductCatalog, ProductKind, RepoPath, Repository},
    repomix::{Repomix, RepomixError},
};

/// What one product's background may take of the prompt: about 12,000 tokens, at four characters
/// to a token. A project's repositories share it, see [`Budget`].
///
/// It is cheap to carry on every turn, because the prompt is cached (see `anthropic`); it is not
/// free to read, so the listed files and the source digest share it.
const MAX_CONTEXT_CHARS: usize = 48_000;
/// The part of [`MAX_CONTEXT_CHARS`] the source digest may take, when there is one. The listed
/// files get the rest, so a long README cannot push the digest out.
const DIGEST_CHARS: usize = 20_000;

/// What one repository's text may take: its share of the product's budget.
///
/// A product has one repository and gets all of [`MAX_CONTEXT_CHARS`]. A project's repositories
/// split it evenly, so five repositories cost a turn about what one does and not five times as
/// much; the price is that each is described more shortly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Budget {
    total: usize,
    digest: usize,
}

impl Budget {
    fn shared_by(repositories: usize) -> Self {
        let parts = repositories.max(1);
        Self {
            total: MAX_CONTEXT_CHARS / parts,
            digest: DIGEST_CHARS / parts,
        }
    }

    /// The room for the listed files when there is a digest: what is left of the budget.
    const fn files_beside_digest(self) -> usize {
        self.total.saturating_sub(self.digest + SEPARATOR.len())
    }
}
/// How long after a failed check or build the server leaves the product alone before trying again.
const RETRY_AFTER_FAILURE: Duration = Duration::from_secs(300);
/// The longest the server leaves a product alone because GitHub asked it to, whatever it asked.
const MAX_RETRY_WAIT: Duration = Duration::from_secs(3600);
/// Bumped when the way the text is laid out changes, so what was built the old way is built again.
const FORMAT_VERSION: u32 = 2;
const FILE_EXTENSION: &str = "md";
const BUILD_RECORD_EXTENSION: &str = "build.json";
/// A file made and removed again at start-up to find out whether the folder can be written.
const PROBE_FILE: &str = ".write-test";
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
    #[error("{} could not be used: {source}", .path.display())]
    Disk {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("none of the product's context files exist and there is no source to summarise")]
    NothingFound,
    #[error("Repomix found no source to outline in a repository that had some before")]
    DigestMissing,
    #[error("unpacking the archive did not finish: {0}")]
    Interrupted(#[source] tokio::task::JoinError),
}

impl ContextError {
    /// How long GitHub asked to be left alone, when this is a rate limit that said so.
    const fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::GitHub(error) => error.retry_after(),
            _ => None,
        }
    }
}

fn disk(path: &Path, source: std::io::Error) -> ContextError {
    ContextError::Disk {
        path: path.to_owned(),
        source,
    }
}

/// How long to leave a product alone after a failure: the usual wait, or as long as GitHub asked
/// when that is longer, but never more than [`MAX_RETRY_WAIT`].
fn back_off_for(asked: Option<Duration>) -> Duration {
    asked.map_or(RETRY_AFTER_FAILURE, |wait| {
        wait.clamp(RETRY_AFTER_FAILURE, MAX_RETRY_WAIT)
    })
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

/// What a text was built from. The same commit built with other inputs (other listed files, a
/// changed budget, another Repomix) is not the same build, so both must match for the text to be
/// kept. It is saved beside the text as JSON.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Provenance {
    commit: CommitSha,
    /// Everything but the commit that decides the text, as one line.
    inputs: String,
}

/// What is held for one product.
#[derive(Debug, Default)]
enum Held {
    #[default]
    Nothing,
    Text {
        body: Arc<str>,
        /// `None` when the file it was read back from had no usable record: it is kept to chat with
        /// but is built again at the next check.
        built_from: Option<Provenance>,
    },
}

/// What is known about one product.
#[derive(Debug, Default)]
struct Known {
    held: Held,
    /// Until when the text counts as checked. `None` before the first check since the start.
    checked_until: Option<Instant>,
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
    fn known(&self) -> MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn text(&self) -> Option<Arc<str>> {
        match &self.known().held {
            Held::Nothing => None,
            Held::Text { body, .. } => Some(Arc::clone(body)),
        }
    }

    fn built_from(&self) -> Option<Provenance> {
        match &self.known().held {
            Held::Text { built_from, .. } => built_from.clone(),
            Held::Nothing => None,
        }
    }

    /// Keeps `body` as the product's text, built from `built_from`. Returns whether the text itself
    /// is different from what was held.
    fn store(&self, body: &str, built_from: Option<Provenance>) -> bool {
        let mut known = self.known();
        let changed = !matches!(&known.held, Held::Text { body: held, .. } if &**held == body);
        known.held = Held::Text {
            body: Arc::from(body),
            built_from,
        };
        changed
    }

    fn is_checked(&self) -> bool {
        self.known()
            .checked_until
            .is_some_and(|until| Instant::now() < until)
    }

    /// Leaves the product alone for `period`.
    fn defer(&self, period: Duration) {
        self.known().checked_until = Some(Instant::now() + period);
    }
}

/// Backs the product off when a build ends without saying how: a panic in it, or the runtime
/// stopping, drops this before [`BackOffUnlessDone::finish`]. Without it the next chat would start
/// the same build again at once, and a build that always panics would do so on every message.
struct BackOffUnlessDone {
    slot: Arc<Slot>,
    product: String,
    finished: bool,
}

impl BackOffUnlessDone {
    fn new(slot: &Arc<Slot>, product: &str) -> Self {
        Self {
            slot: Arc::clone(slot),
            product: product.to_owned(),
            finished: false,
        }
    }

    fn finish(mut self) {
        self.finished = true;
    }
}

impl Drop for BackOffUnlessDone {
    fn drop(&mut self) {
        if !self.finished {
            tracing::error!(product = %self.product, "building the product context ended without finishing, so the earlier text is kept");
            self.slot.defer(RETRY_AFTER_FAILURE);
        }
    }
}

#[derive(Debug)]
pub struct ProductContext {
    github: GitHub,
    repomix: Repomix,
    /// [`Repomix::identity`], read once: a build made with another one is another build.
    repomix_identity: String,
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

/// The listed files and the source digest as one text within `budget`. The files give way to the
/// digest's share when there is a digest, so a long README cannot push it out.
fn assemble(sections: &[String], digest: Option<&str>, budget: Budget) -> String {
    let files_budget = if digest.is_some() {
        budget.files_beside_digest()
    } else {
        budget.total
    };
    let files = (!sections.is_empty()).then(|| cap(sections.join(SEPARATOR), files_budget));
    [files.as_deref(), digest]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(SEPARATOR)
}

/// The listed files that the unpacked repository has, each under a heading with its path. A path
/// the repository lacks (a changelog, say) is skipped; so is one that was too large to unpack
/// (`too_large`, from the archive), which is said in the log because the text will lack it.
async fn read_listed_files(
    product: &str,
    root: &Path,
    paths: &[RepoPath],
    too_large: &[PathBuf],
) -> Result<Vec<String>, ContextError> {
    let mut sections = Vec::new();
    for path in paths {
        if too_large
            .iter()
            .any(|large| large == Path::new(path.as_str()))
        {
            tracing::warn!(%product, path = path.as_str(), "a listed context file is too large to read, so the text lacks it");
            continue;
        }
        // A `RepoPath` is a plain relative path by construction and the unpacked tree holds no
        // links, so this cannot leave `root`.
        match tokio::fs::read(root.join(path.as_str())).await {
            Ok(bytes) => {
                let text = String::from_utf8(bytes).unwrap_or_else(|error| {
                    tracing::warn!(%product, path = path.as_str(), "a listed context file is not valid UTF-8, so unreadable characters are replaced");
                    String::from_utf8_lossy(error.as_bytes()).into_owned()
                });
                sections.push(format!("## {}\n\n{}", path.as_str(), text.trim()));
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(disk(Path::new(path.as_str()), error)),
        }
    }
    Ok(sections)
}

impl ProductContext {
    /// # Errors
    ///
    /// When the HTTP client cannot be built or Repomix's script cannot be located.
    pub fn new(config: &ContextConfig) -> anyhow::Result<Self> {
        let repomix = Repomix::new(&config.node_bin, &config.repomix_entry)?;
        Ok(Self {
            github: GitHub::new(&config.github)?,
            repomix_identity: repomix.identity(),
            repomix,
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

    /// Drops the text built for the repositories stored under `keys` (see [`Repository::key`]),
    /// from memory and from disk, so a repository that was removed or renamed leaves no stale
    /// text behind. A key with nothing held is skipped. A file that cannot be removed is logged:
    /// the repository is already gone from the list, so nothing reads it any more.
    pub async fn forget(&self, keys: &[String]) {
        {
            let mut slots = self.slots.lock().unwrap_or_else(PoisonError::into_inner);
            for key in keys {
                slots.remove(key);
            }
        }
        for key in keys {
            self.remove_files(key).await;
        }
    }

    /// Removes the text and the build record kept on disk for `key`. A file that is not there is
    /// skipped; one that cannot be removed is logged.
    async fn remove_files(&self, key: &str) {
        for extension in [FILE_EXTENSION, BUILD_RECORD_EXTENSION] {
            let path = self.file_path(key, extension);
            match tokio::fs::remove_file(&path).await {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    tracing::warn!(%error, path = %path.display(), "stale product text could not be removed");
                }
            }
        }
    }

    /// Whether `slot` is still the one held for `key`: [`ProductContext::forget`] takes it out.
    fn holds(&self, key: &str, slot: &Arc<Slot>) -> bool {
        self.slots
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(key)
            .is_some_and(|held| Arc::ptr_eq(held, slot))
    }

    /// The background text held for a product, when there is any.
    #[must_use]
    pub fn get(&self, product_id: &str) -> Option<Arc<str>> {
        self.slot(product_id).text()
    }

    /// What the assistant is told about `product`: the text of its repository, or, for a project,
    /// each repository's text under a heading that names it. `None` when nothing is held yet.
    #[must_use]
    pub fn background(&self, product: &Product) -> Option<Arc<str>> {
        let held: Vec<(&Repository, Arc<str>)> = product
            .read_repositories()
            .filter_map(|repo| self.get(&repo.key).map(|text| (repo, text)))
            .collect();
        match held.as_slice() {
            [] => None,
            // A product is one repository: its text as it is, with no heading to say which.
            [(_, text)] if product.kind == ProductKind::Product => Some(Arc::clone(text)),
            _ => Some(Arc::from(
                held.iter()
                    .map(|(repo, text)| {
                        format!(
                            "# Repository {}: {}\n\n{text}",
                            repo.source.repo.as_str(),
                            repo.name
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(SEPARATOR)
                    .as_str(),
            )),
        }
    }

    /// A product's file with `extension`. Product ids are validated slugs, so this cannot leave
    /// the folder.
    fn file_path(&self, product_id: &str, extension: &str) -> PathBuf {
        self.dir.join(format!("{product_id}.{extension}"))
    }

    /// Everything but the commit that decides a repository's text; see [`Provenance`]. Repomix
    /// counts only for one that uses it, so a new Repomix does not rebuild every README.
    fn inputs(&self, source: &ContextSource, budget: Budget) -> String {
        let paths: Vec<&str> = source.paths.iter().map(RepoPath::as_str).collect();
        let repomix = if source.source_digest {
            self.repomix_identity.clone()
        } else {
            "no source digest".to_owned()
        };
        let Budget { total, digest } = budget;
        format!(
            "format {FORMAT_VERSION}; paths {paths:?}; budget {total}, digest {digest}; {repomix}"
        )
    }

    /// Whether the folder the text is kept in can be written, said in the log when it cannot: the
    /// server still works, from memory, but a restart then builds every text again.
    async fn check_writable(&self) {
        let probe = self.dir.join(PROBE_FILE);
        let wrote = async {
            tokio::fs::create_dir_all(&self.dir).await?;
            tokio::fs::write(&probe, "").await?;
            tokio::fs::remove_file(&probe).await
        }
        .await;
        if let Err(error) = wrote {
            tracing::warn!(dir = %self.dir.display(), %error, "PRODUCT_CONTEXT_DIR cannot be written, so product context is kept in memory only and does not survive a restart");
        }
    }

    /// Reads back what an earlier run wrote, so the text is there before the first check ends and
    /// a restart does not rebuild what has not changed.
    pub async fn load(&self, products: &ProductCatalog) {
        self.check_writable().await;
        let mut loaded = 0_usize;
        for product in products.all().iter().flat_map(Product::read_repositories) {
            let path = self.file_path(&product.key, FILE_EXTENSION);
            let text = match tokio::fs::read_to_string(&path).await {
                Ok(text) if !text.trim().is_empty() => text,
                Ok(_) => continue,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => {
                    tracing::warn!(product = %product.key, path = %path.display(), %error, "could not read the product context file");
                    continue;
                }
            };
            let built_from = self.read_record(&product.key).await;
            self.slot(&product.key).store(&text, built_from);
            loaded += 1;
        }
        tracing::info!(loaded, "product context loaded from files");
    }

    /// What the saved text was built from. Missing is normal (an older version, or a write that
    /// stopped between the two files); unreadable or damaged is said, and either way the next check
    /// builds the text again.
    async fn read_record(&self, product_id: &str) -> Option<Provenance> {
        let path = self.file_path(product_id, BUILD_RECORD_EXTENSION);
        match tokio::fs::read_to_string(&path).await {
            Ok(text) => serde_json::from_str(&text)
                .inspect_err(|error| {
                    tracing::warn!(product = %product_id, path = %path.display(), %error, "the product context build record is damaged, so the text is built again");
                })
                .ok(),
            Err(error) if error.kind() == ErrorKind::NotFound => None,
            Err(error) => {
                tracing::warn!(product = %product_id, path = %path.display(), %error, "could not read the product context build record, so the text is built again");
                None
            }
        }
    }

    /// Makes sure the product's text is current, without waiting for a build: when a repository
    /// has changed, starts the build in the background and answers [`Readiness::Building`]. Call it
    /// again to find out when it is done.
    ///
    /// Each repository of a project is checked and built on its own, all at once. It asks GitHub
    /// once per check interval; after a failure it leaves a repository alone for
    /// [`RETRY_AFTER_FAILURE`] (longer if GitHub asked) and meanwhile answers from memory.
    pub async fn prepare(self: &Arc<Self>, product: &Product) -> Readiness {
        let budget = Budget::shared_by(product.read_repositories().count());
        let mut readiness = Readiness::Ready;
        for repo in product.read_repositories() {
            if self.prepare_repository(repo, budget).await == Readiness::Building {
                readiness = Readiness::Building;
            }
        }
        readiness
    }

    /// Returns when the product's text is current, or as current as it can be: a build that is
    /// running is waited for, and one that fails leaves the earlier text.
    pub async fn wait_until_ready(self: &Arc<Self>, product: &Product) {
        let budget = Budget::shared_by(product.read_repositories().count());
        for repo in product.read_repositories() {
            self.prepare_repository(repo, budget).await;
            // The build holds this lock to its end; getting it means it is over, well or badly.
            // Taken whatever `prepare_repository` answered: a build marks the text as checked
            // before it has written its files, so a caller that came late saw `Ready` while the
            // files were still being written and went on to read them.
            let slot = self.slot(&repo.key);
            let _over = slot.working.lock().await;
        }
    }

    async fn prepare_repository(self: &Arc<Self>, repo: &Repository, budget: Budget) -> Readiness {
        let source = &repo.source;
        let slot = self.slot(&repo.key);
        if slot.is_checked() {
            return Readiness::Ready;
        }
        // Taking the lock is claiming the check. Someone else holding it is already checking or
        // building, and the caller waits for them.
        let Ok(claim) = Arc::clone(&slot.working).try_lock_owned() else {
            return Readiness::Building;
        };
        // They may have finished between the check above and the claim.
        if slot.is_checked() {
            return Readiness::Ready;
        }
        match self.github.head_sha(&source.repo).await {
            Ok(commit) => {
                let wanted = Provenance {
                    commit,
                    inputs: self.inputs(source, budget),
                };
                if slot.built_from().as_ref() == Some(&wanted) {
                    slot.defer(self.check_interval);
                    tracing::info!(product = %repo.key, "product context is current");
                    return Readiness::Ready;
                }
                let this = Arc::clone(self);
                let key = repo.key.clone();
                let source = source.clone();
                // A task of its own, so the build goes on if the person who started it leaves, and
                // holding the claim until it is done.
                tokio::spawn(async move {
                    this.rebuild(&key, &source, budget, &slot, wanted).await;
                    drop(claim);
                });
                Readiness::Building
            }
            Err(error) => {
                let wait = back_off_for(error.retry_after());
                tracing::warn!(product = %repo.key, %error, retry_in_secs = wait.as_secs(), "checking the product's repository failed, so the earlier text is kept");
                slot.defer(wait);
                Readiness::Ready
            }
        }
    }

    async fn rebuild(
        &self,
        id: &str,
        source: &ContextSource,
        budget: Budget,
        slot: &Arc<Slot>,
        built_from: Provenance,
    ) {
        let guard = BackOffUnlessDone::new(slot, id);
        let had_digest = slot
            .text()
            .is_some_and(|text| digest::contains_digest(&text));
        match self
            .build(id, source, budget, &built_from.commit, had_digest)
            .await
        {
            Ok(text) => {
                let changed = slot.store(&text, Some(built_from.clone()));
                slot.defer(self.check_interval);
                if let Err(error) = self.write_files(id, &text, &built_from).await {
                    tracing::warn!(product = %id, %error, "could not write the product context, so it is kept in memory only");
                }
                // The repository may have been forgotten (removed, or pointed elsewhere) while this
                // build ran: its text must not be left on disk under the key, to be read again at
                // the next start. Looked at after writing, so that whichever of the two comes last,
                // forgetting or this write, nothing is left behind.
                if !self.holds(id, slot) {
                    self.remove_files(id).await;
                    tracing::info!(product = %id, "the repository was forgotten while its text was built, so the text is dropped");
                }
                tracing::info!(product = %id, changed, "product context built");
            }
            Err(error) => {
                let wait = back_off_for(error.retry_after());
                tracing::warn!(product = %id, %error, retry_in_secs = wait.as_secs(), "building the product context failed, so the earlier text is kept");
                slot.defer(wait);
            }
        }
        guard.finish();
    }

    /// Makes the text for the repository at `sha`: download, unpack, read, pack, assemble. All of
    /// it happens in a scratch folder that is removed however this ends. `had_digest` is whether
    /// the text being replaced had a source digest: losing it is then a failure, not a result.
    async fn build(
        &self,
        id: &str,
        source: &ContextSource,
        budget: Budget,
        sha: &CommitSha,
        had_digest: bool,
    ) -> Result<String, ContextError> {
        let work = tempfile::tempdir().map_err(|error| disk(&std::env::temp_dir(), error))?;
        let archive_path = work.path().join(ARCHIVE_FILE);
        let source_dir = work.path().join(SOURCE_DIR);
        tokio::fs::create_dir(&source_dir)
            .await
            .map_err(|error| disk(&source_dir, error))?;

        self.github
            .download_archive(&source.repo, sha, &archive_path)
            .await?;
        let unpack_into = source_dir.clone();
        let skipped =
            tokio::task::spawn_blocking(move || archive::extract(&archive_path, &unpack_into))
                .await
                .map_err(ContextError::Interrupted)??;

        let sections =
            read_listed_files(id, &source_dir, &source.paths, &skipped.too_large).await?;
        let digest = if source.source_digest {
            let files = self.repomix.pack(&source_dir).await?;
            let digest = digest::render(&files, budget.digest);
            if digest.is_none() {
                tracing::warn!(product = %id, source_files = files.len(), "Repomix gave no source to outline for the product context");
                if had_digest {
                    return Err(ContextError::DigestMissing);
                }
            }
            digest
        } else {
            None
        };
        if sections.is_empty() && digest.is_none() {
            return Err(ContextError::NothingFound);
        }
        Ok(assemble(&sections, digest.as_deref(), budget))
    }

    /// Writes the text and, beside it, what it was built from. The text goes first, so a stop in
    /// between leaves a text with an older record beside it, which only costs one more build.
    async fn write_files(
        &self,
        id: &str,
        text: &str,
        built_from: &Provenance,
    ) -> Result<(), ContextError> {
        tokio::fs::create_dir_all(&self.dir)
            .await
            .map_err(|error| disk(&self.dir, error))?;
        let text_path = self.file_path(id, FILE_EXTENSION);
        write_atomically(&text_path, text)
            .await
            .map_err(|error| disk(&text_path, error))?;
        let record_path = self.file_path(id, BUILD_RECORD_EXTENSION);
        let record =
            serde_json::to_string(built_from).map_err(|error| disk(&record_path, error.into()))?;
        write_atomically(&record_path, &record)
            .await
            .map_err(|error| disk(&record_path, error))
    }
}

#[cfg(test)]
// A failed unwrap or expect in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::fs;

    use github_mock::Mock;
    use url::Url;

    use super::*;
    use crate::config::GitHubConfig;

    /// The products the tests read. `PATHS` is what product `a` lists.
    const PRODUCTS: &str = r#"{"projects": [
        {"id": "proj", "name": "Proj", "summary": "s", "description": "A project of two repositories.",
         "jira_projects": [{"project_key": "CAT"}],
         "products": [
            {"id": "one", "name": "One", "description": "The first part.",
             "context": {"repo": "o/one", "paths": ["README.md"]}},
            {"id": "two", "name": "Two", "description": "The second part.",
             "context": {"repo": "o/two", "paths": ["README.md"]}}]},
        {"id": "mixed", "name": "Mixed", "summary": "s", "description": "One repository read, one only named.",
         "jira_projects": [{"project_key": "CAT"}],
         "products": [
            {"id": "one", "name": "One", "description": "The first part.",
             "context": {"repo": "o/one", "paths": ["README.md"]}},
            {"id": "private", "name": "Private", "description": "Never read.",
             "context": {"repo": "o/private", "read": false}}]}
    ], "products": [
        {"id": "a", "name": "A", "summary": "s", "description": "d",
         "context": {"repo": "o/a", "paths": [PATHS], "source_digest": true},
         "jira_projects": [{"project_key": "IMPL"}]},
        {"id": "plain", "name": "Plain", "summary": "s", "description": "d",
         "context": {"repo": "o/plain", "paths": ["README.md"]},
         "jira_projects": [{"project_key": "IMPL"}]},
        {"id": "none", "name": "None", "summary": "s", "description": "d",
         "jira_projects": [{"project_key": "IMPL"}]}
    ]}"#;
    const BOTH_FILES: &str = r#""README.md", "CHANGELOG.md""#;

    /// What the fake Repomix says the source is.
    const OUTLINE: &str = "def outline()";

    fn products(paths: &str) -> ProductCatalog {
        ProductCatalog::from_json(&PRODUCTS.replace("PATHS", paths)).unwrap()
    }

    /// A fake GitHub, a fake Repomix and a folder for the text, all in one scratch folder that goes
    /// when the test ends. Each `context` call is a server start: same folder, new memory.
    struct Fixture {
        work: tempfile::TempDir,
        url: Url,
        mock: Mock,
        catalog: ProductCatalog,
    }

    impl Fixture {
        async fn new() -> Self {
            let (router, mock) = github_mock::app();
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
            tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
            let work = tempfile::tempdir().unwrap();
            fs::create_dir(work.path().join("tools")).unwrap();
            fs::write(work.path().join("tools/fake.sh"), FAKE_REPOMIX).unwrap();
            Self {
                work,
                url,
                mock,
                catalog: products(BOTH_FILES),
            }
        }

        fn product(&self, id: &str) -> &Product {
            self.catalog.get(id).unwrap()
        }

        /// Makes the fake Repomix behave in `way`: `fail` exits with an error, `empty` finds no
        /// source.
        fn repomix_will(&self, way: &str) {
            fs::write(self.work.path().join("tools").join(way), "").unwrap();
        }

        fn kept(&self) -> PathBuf {
            self.work.path().join("kept")
        }

        /// A started server reading the fake GitHub, checking again after `interval`.
        fn context(&self, interval: Duration) -> Arc<ProductContext> {
            let config = ContextConfig {
                github: GitHubConfig {
                    api_base_url: self.url.clone(),
                    archive_base_url: self.url.clone(),
                },
                dir: self.kept(),
                check_interval: interval,
                node_bin: PathBuf::from("/bin/sh"),
                repomix_entry: self.work.path().join("tools/fake.sh"),
            };
            Arc::new(ProductContext::new(&config).unwrap())
        }

        /// How many requests the fake GitHub has had.
        fn asked(&self) -> usize {
            self.mock.requests().len()
        }
    }

    /// A stand-in for Repomix (see `repomix`'s tests): finds the output path in the configuration
    /// it is given and writes one file there, unless a flag file sits beside it.
    const FAKE_REPOMIX: &str = r#"[ -e "$(dirname "$0")/fail" ] && exit 1
out=$(sed -n 's/.*"filePath":"\([^"]*\)".*/\1/p' "$3")
if [ -e "$(dirname "$0")/empty" ]; then
  printf '{"files":{}}' > "$out"
else
  printf '{"files":{"src/a.py":"def outline()"}}' > "$out"
fi
"#;

    fn text(context: &ProductContext, id: &str) -> String {
        context.get(id).expect("has text").to_string()
    }

    /// Waits, without a fixed sleep, until `done`: for something another task has to do.
    async fn until(what: &str, mut done: impl FnMut() -> bool) {
        for _ in 0..1_000 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert!(done(), "timed out waiting for {what}");
    }

    const ONE_HOUR: Duration = Duration::from_secs(3600);

    #[tokio::test]
    async fn a_new_commit_is_built_into_the_listed_files_and_an_outline_of_the_source() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha is a tool.");
        fx.mock.put("o/a/CHANGELOG.md", "1.0 first release");
        fx.mock.put("o/a/src/a.py", "def outline(): pass");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("a")).await;

        let text = text(&context, "a");
        assert!(text.starts_with(
            "## README.md\n\nAlpha is a tool.\n\n## CHANGELOG.md\n\n1.0 first release"
        ));
        assert!(text.contains("## Source code (compressed)"));
        assert!(text.contains(OUTLINE));
    }

    #[tokio::test]
    async fn a_listed_file_the_repository_lacks_is_skipped() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha is a tool.");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("a")).await;

        assert!(!text(&context, "a").contains("CHANGELOG"));
    }

    #[tokio::test]
    async fn a_listed_file_too_large_to_unpack_is_left_out_and_the_others_are_kept() {
        let fx = Fixture::new().await;
        fx.mock.put(
            "o/a/README.md",
            &"x".repeat(usize::try_from(archive::LIMITS.file_bytes).unwrap() + 1),
        );
        fx.mock.put("o/a/CHANGELOG.md", "1.0 first release");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("a")).await;

        let text = text(&context, "a");
        assert!(text.contains("## CHANGELOG.md"));
        assert!(!text.contains("## README.md"));
    }

    #[tokio::test]
    async fn the_same_commit_is_checked_but_never_downloaded_again() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        // An interval of nothing makes every call check, which is what is under test.
        let context = fx.context(Duration::ZERO);

        context.wait_until_ready(fx.product("a")).await;
        context.wait_until_ready(fx.product("a")).await;

        assert_eq!(fx.asked(), 3);
        assert_eq!(fx.mock.downloads(), 1);
    }

    #[tokio::test]
    async fn within_the_check_interval_github_is_not_asked_at_all() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let context = fx.context(ONE_HOUR);
        context.wait_until_ready(fx.product("a")).await;
        let asked = fx.asked();

        // A push happens, but the repository was looked at a moment ago.
        fx.mock.put("o/a/README.md", "Alpha, changed");
        assert_eq!(context.prepare(fx.product("a")).await, Readiness::Ready);
        context.wait_until_ready(fx.product("a")).await;

        assert_eq!(fx.asked(), asked);
        assert!(!text(&context, "a").contains("changed"));
    }

    #[tokio::test]
    async fn a_new_commit_replaces_the_text() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let context = fx.context(Duration::ZERO);
        context.wait_until_ready(fx.product("a")).await;

        fx.mock.put("o/a/README.md", "Alpha, rewritten");
        context.wait_until_ready(fx.product("a")).await;

        assert!(text(&context, "a").contains("Alpha, rewritten"));
        assert_eq!(fx.mock.downloads(), 2);
    }

    #[tokio::test]
    async fn a_failed_check_keeps_the_earlier_text_and_is_not_repeated_at_once() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let context = fx.context(Duration::ZERO);
        context.wait_until_ready(fx.product("a")).await;
        fx.mock.put("o/a/README.md", "Alpha, rewritten");
        fx.mock.fail_next_head(503);

        assert_eq!(context.prepare(fx.product("a")).await, Readiness::Ready);
        let asked = fx.asked();
        // The next chat does not ask again straight away, though the interval is nothing.
        assert_eq!(context.prepare(fx.product("a")).await, Readiness::Ready);

        assert_eq!(fx.asked(), asked);
        assert!(!text(&context, "a").contains("rewritten"));
    }

    #[tokio::test]
    async fn forgetting_a_repository_drops_its_text_from_memory_and_disk_and_leaves_the_others() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.put("o/plain/README.md", "Plain text");
        let context = fx.context(Duration::ZERO);
        context.wait_until_ready(fx.product("a")).await;
        context.wait_until_ready(fx.product("plain")).await;
        assert!(fx.kept().join("a.md").exists() && fx.kept().join("a.build.json").exists());

        context
            .forget(&["a".to_owned(), "never-built".to_owned()])
            .await;

        assert!(context.get("a").is_none());
        assert!(!fx.kept().join("a.md").exists());
        assert!(!fx.kept().join("a.build.json").exists());
        assert!(text(&context, "plain").contains("Plain text"));
        assert!(fx.kept().join("plain.md").exists());
    }

    #[tokio::test]
    async fn a_build_that_is_running_when_its_repository_is_forgotten_leaves_no_files_behind() {
        // An editor repoints or removes the repository while its text is being built: the build
        // must not write the old repository's text back under the key afterwards.
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.hold_archive();
        let context = fx.context(Duration::ZERO);
        assert_eq!(context.prepare(fx.product("a")).await, Readiness::Building);
        while fx.mock.downloads() == 0 {
            tokio::task::yield_now().await;
        }

        context.forget(&["a".to_owned()]).await;
        fx.mock.release_archive();
        tokio::time::sleep(Duration::from_millis(500)).await;

        assert!(!fx.kept().join("a.md").exists(), "the old text came back");
        assert!(!fx.kept().join("a.build.json").exists());
        assert!(context.get("a").is_none());
    }

    #[tokio::test]
    async fn a_failed_download_keeps_the_earlier_text_whole() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let context = fx.context(Duration::ZERO);
        context.wait_until_ready(fx.product("a")).await;
        let before = text(&context, "a");
        fx.mock.put("o/a/README.md", "Alpha, rewritten");
        fx.mock.fail_next_archive(500);

        context.wait_until_ready(fx.product("a")).await;

        assert_eq!(text(&context, "a"), before);
    }

    #[tokio::test]
    async fn a_failed_repomix_run_keeps_the_earlier_text_whole() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let context = fx.context(Duration::ZERO);
        context.wait_until_ready(fx.product("a")).await;
        let before = text(&context, "a");
        fx.mock.put("o/a/README.md", "Alpha, rewritten");
        // The README alone would build, but a rebuild is one piece: all new or all old.
        fx.repomix_will("fail");

        context.wait_until_ready(fx.product("a")).await;

        assert_eq!(text(&context, "a"), before);
    }

    /// Runs a build that fails and checks that the product is then left alone, though the check
    /// interval is nothing: no second commit check, no second download.
    async fn assert_a_failed_build_is_not_started_again_at_once(fx: &Fixture, product: &str) {
        let context = fx.context(Duration::ZERO);

        context.wait_until_ready(fx.product(product)).await;
        let asked = fx.asked();
        context.wait_until_ready(fx.product(product)).await;

        assert_eq!(fx.mock.downloads(), 1, "the build ran once");
        assert_eq!(fx.asked(), asked, "nothing more was asked of GitHub");
        assert!(context.get(product).is_none());
    }

    #[tokio::test]
    async fn a_failed_download_is_not_tried_again_at_once() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.fail_next_archive(500);

        assert_a_failed_build_is_not_started_again_at_once(&fx, "a").await;
    }

    #[tokio::test]
    async fn a_failed_repomix_run_is_not_tried_again_at_once() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.repomix_will("fail");

        assert_a_failed_build_is_not_started_again_at_once(&fx, "a").await;
    }

    #[tokio::test]
    async fn a_repository_with_nothing_to_read_is_not_tried_again_at_once() {
        let fx = Fixture::new().await;
        fx.mock.put("o/plain/other.txt", "not listed");

        assert_a_failed_build_is_not_started_again_at_once(&fx, "plain").await;
    }

    #[test]
    fn a_build_that_ends_without_finishing_backs_the_product_off() {
        let slot = Arc::new(Slot::default());

        drop(BackOffUnlessDone::new(&slot, "a"));

        assert!(slot.is_checked());
    }

    #[test]
    fn a_build_that_finishes_leaves_the_decision_to_its_result() {
        let slot = Arc::new(Slot::default());

        BackOffUnlessDone::new(&slot, "a").finish();

        assert!(!slot.is_checked());
    }

    #[test]
    #[allow(clippy::panic, reason = "a panic is what this test makes happen")]
    fn a_build_that_panics_backs_the_product_off() {
        let slot = Arc::new(Slot::default());

        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _guard = BackOffUnlessDone::new(&slot, "a");
            panic!("the build went wrong");
        }));

        assert!(outcome.is_err());
        assert!(slot.is_checked());
    }

    #[test]
    fn a_failure_waits_the_usual_time_or_what_github_asked_within_bounds() {
        let secs = Duration::from_secs;

        assert_eq!(back_off_for(None), RETRY_AFTER_FAILURE);
        // Asked for less than the usual: the usual.
        assert_eq!(back_off_for(Some(secs(10))), RETRY_AFTER_FAILURE);
        assert_eq!(back_off_for(Some(secs(600))), secs(600));
        // Asked for a day: an hour, so a bad header cannot silence a product for long.
        assert_eq!(back_off_for(Some(secs(86_400))), MAX_RETRY_WAIT);
    }

    #[tokio::test]
    async fn a_caller_that_gives_up_during_a_build_does_not_stop_it() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.hold_archive();
        let context = fx.context(ONE_HOUR);

        // The person's request is dropped while the download is still held.
        let waited = tokio::time::timeout(
            Duration::from_millis(50),
            context.wait_until_ready(fx.product("a")),
        )
        .await;
        assert!(waited.is_err(), "the build was still running");
        until("the download to start", || fx.mock.downloads() == 1).await;
        fx.mock.release_archive();

        until("the text", || context.get("a").is_some()).await;
        assert_eq!(fx.mock.downloads(), 1);
    }

    #[tokio::test]
    async fn people_who_arrive_together_share_one_build() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.hold_archive();
        let context = fx.context(ONE_HOUR);
        let product = fx.product("a");

        tokio::join!(
            context.wait_until_ready(product),
            context.wait_until_ready(product),
            context.wait_until_ready(product),
            async {
                until("the download to start", || fx.mock.downloads() >= 1).await;
                fx.mock.release_archive();
            },
        );

        assert_eq!(fx.mock.downloads(), 1);
        // All three ended with the text in place, not just the one that started the build.
        assert!(text(&context, "a").contains("Alpha"));
    }

    #[tokio::test]
    async fn preparing_says_building_while_the_text_is_made_and_ready_after() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.hold_archive();
        let context = fx.context(ONE_HOUR);
        let product = fx.product("a");

        let first = context.prepare(product).await;
        let second = context.prepare(product).await;
        fx.mock.release_archive();
        context.wait_until_ready(product).await;
        let after = context.prepare(product).await;

        assert_eq!(
            (first, second, after),
            (Readiness::Building, Readiness::Building, Readiness::Ready)
        );
    }

    #[tokio::test]
    async fn a_restart_reads_the_text_and_record_back_and_does_not_build_what_has_not_changed() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let first = fx.context(ONE_HOUR);
        first.wait_until_ready(fx.product("a")).await;

        let restarted = fx.context(ONE_HOUR);
        restarted.load(&fx.catalog).await;
        // The text is there before anything is asked of GitHub.
        assert_eq!(text(&restarted, "a"), text(&first, "a"));
        restarted.wait_until_ready(fx.product("a")).await;

        assert_eq!(fx.mock.downloads(), 1);
    }

    #[tokio::test]
    async fn a_restart_when_github_is_down_still_has_the_text() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.context(ONE_HOUR).wait_until_ready(fx.product("a")).await;

        let restarted = fx.context(ONE_HOUR);
        restarted.load(&fx.catalog).await;
        fx.mock.fail_next_head(503);
        restarted.wait_until_ready(fx.product("a")).await;

        assert!(text(&restarted, "a").contains("Alpha"));
    }

    #[tokio::test]
    async fn the_same_commit_is_built_again_when_what_it_is_built_from_changed() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.mock.put("o/a/CHANGELOG.md", "1.0 first release");
        fx.context(ONE_HOUR).wait_until_ready(fx.product("a")).await;

        // Restarted with the changelog no longer listed: same commit, other inputs.
        let narrower = products(r#""README.md""#);
        let restarted = fx.context(ONE_HOUR);
        restarted.load(&narrower).await;
        restarted.wait_until_ready(narrower.get("a").unwrap()).await;

        assert_eq!(fx.mock.downloads(), 2);
        assert!(!text(&restarted, "a").contains("CHANGELOG"));
    }

    /// Writes a text, damages what it was built from, restarts, and checks that the next check
    /// builds again instead of trusting the text.
    async fn assert_a_restart_rebuilds_after(damage: impl FnOnce(&Path)) {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.context(ONE_HOUR).wait_until_ready(fx.product("a")).await;
        damage(&fx.kept().join("a.build.json"));

        let restarted = fx.context(ONE_HOUR);
        restarted.load(&fx.catalog).await;
        // The text is still there to chat with while the check runs.
        assert!(text(&restarted, "a").contains("Alpha"));
        restarted.wait_until_ready(fx.product("a")).await;

        assert_eq!(fx.mock.downloads(), 2);
    }

    #[tokio::test]
    async fn a_damaged_build_record_means_the_text_is_built_again() {
        assert_a_restart_rebuilds_after(|record| fs::write(record, "{ not json").unwrap()).await;
    }

    #[tokio::test]
    async fn a_missing_build_record_means_the_text_is_built_again() {
        assert_a_restart_rebuilds_after(|record| fs::remove_file(record).unwrap()).await;
    }

    #[tokio::test]
    async fn a_record_with_a_commit_that_is_not_one_is_damaged() {
        assert_a_restart_rebuilds_after(|record| {
            fs::write(record, r#"{"commit": "../../etc", "inputs": ""}"#).unwrap();
        })
        .await;
    }

    #[tokio::test]
    async fn a_folder_that_cannot_be_written_still_gives_the_text_from_memory() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        // A file where the folder should be: nothing can be written under it.
        fs::write(fx.kept(), "").unwrap();
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("a")).await;

        assert!(text(&context, "a").contains("Alpha"));
    }

    #[tokio::test]
    async fn losing_the_source_digest_keeps_the_earlier_text_and_backs_off() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        let context = fx.context(Duration::ZERO);
        context.wait_until_ready(fx.product("a")).await;
        let before = text(&context, "a");
        assert!(before.contains(OUTLINE));
        // The repository changes, and Repomix then finds no source at all.
        fx.mock.put("o/a/README.md", "Alpha, rewritten");
        fx.repomix_will("empty");

        context.wait_until_ready(fx.product("a")).await;
        let asked = fx.asked();
        context.wait_until_ready(fx.product("a")).await;

        assert_eq!(text(&context, "a"), before);
        assert_eq!(fx.asked(), asked, "it backed off");
    }

    #[tokio::test]
    async fn a_first_build_without_source_to_outline_is_the_listed_files_alone() {
        let fx = Fixture::new().await;
        fx.mock.put("o/a/README.md", "Alpha");
        fx.repomix_will("empty");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("a")).await;

        assert_eq!(text(&context, "a"), "## README.md\n\nAlpha");
    }

    #[tokio::test]
    async fn a_product_without_a_source_digest_never_runs_repomix() {
        let fx = Fixture::new().await;
        fx.mock.put("o/plain/README.md", "Plain");
        // Were Repomix run it would fail, and nothing would be built.
        fx.repomix_will("fail");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("plain")).await;

        assert_eq!(text(&context, "plain"), "## README.md\n\nPlain");
    }

    #[tokio::test]
    async fn a_repository_with_none_of_the_listed_files_and_no_digest_builds_nothing() {
        let fx = Fixture::new().await;
        fx.mock.put("o/plain/other.txt", "not listed");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("plain")).await;

        assert!(context.get("plain").is_none());
    }

    #[tokio::test]
    async fn a_product_with_no_repository_is_always_ready_and_asks_nothing() {
        let fx = Fixture::new().await;
        let context = fx.context(Duration::ZERO);

        assert_eq!(context.prepare(fx.product("none")).await, Readiness::Ready);
        assert_eq!(fx.asked(), 0);
    }

    #[test]
    fn storing_a_text_says_whether_it_is_different_from_the_one_held() {
        let slot = Slot::default();

        assert!(slot.store("one", None));
        assert!(!slot.store("one", None));
        assert!(slot.store("two", None));
        assert_eq!(&*slot.text().unwrap(), "two");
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

        let text = assemble(&readme, Some(&digest), Budget::shared_by(1));

        assert!(text.chars().count() <= MAX_CONTEXT_CHARS);
        assert!(text.ends_with(&digest));
    }

    #[test]
    fn a_projects_repositories_split_one_budget_between_them() {
        let whole = Budget::shared_by(1);
        let fifth = Budget::shared_by(5);

        assert_eq!(whole.total, MAX_CONTEXT_CHARS);
        assert_eq!(fifth.total * 5, MAX_CONTEXT_CHARS);
        assert_eq!(fifth.digest * 5, DIGEST_CHARS);
        // Five repositories together cost a turn what one does, not five times as much.
        let readme = vec!["x".repeat(MAX_CONTEXT_CHARS)];
        let digest = "d".repeat(fifth.digest);
        let text = assemble(&readme, Some(&digest), fifth);
        assert!(
            text.chars().count() <= fifth.total,
            "{}",
            text.chars().count()
        );
        assert!(text.ends_with(&digest));
    }

    #[test]
    fn no_number_of_repositories_leaves_a_negative_room_for_files() {
        for repositories in [0, 1, 8, 1000] {
            let budget = Budget::shared_by(repositories);
            assert!(budget.total >= budget.files_beside_digest());
        }
    }

    #[test]
    fn without_a_digest_the_listed_files_get_the_whole_budget() {
        let readme = vec!["x".repeat(MAX_CONTEXT_CHARS - 10)];

        assert_eq!(assemble(&readme, None, Budget::shared_by(1)), readme[0]);
    }

    #[tokio::test]
    async fn a_project_reads_each_of_its_repositories_and_names_each_in_its_background() {
        let fx = Fixture::new().await;
        fx.mock.put("o/one/README.md", "The first part's readme.");
        fx.mock.put("o/two/README.md", "The second part's readme.");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("proj")).await;

        let background = context.background(fx.product("proj")).expect("has text");
        let one = background
            .find("# Repository o/one: One")
            .expect("first heading");
        let two = background
            .find("# Repository o/two: Two")
            .expect("second heading");
        assert!(one < two, "in the order of the file");
        // The description is in the prompt's list of repositories already, so it is not repeated here.
        assert!(
            background
                .contains("# Repository o/one: One\n\n## README.md\n\nThe first part's readme.")
        );
        assert!(!background.contains("The first part.\n"));
        assert!(background.contains("The second part's readme."));
    }

    #[tokio::test]
    async fn a_products_background_is_its_text_with_no_heading() {
        let fx = Fixture::new().await;
        fx.mock.put("o/plain/README.md", "Plain readme.");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("plain")).await;

        let background = context.background(fx.product("plain")).expect("has text");
        assert_eq!(&*background, "## README.md\n\nPlain readme.");
        assert!(context.background(fx.product("none")).is_none());
    }

    #[tokio::test]
    async fn a_projects_repositories_share_the_budget_so_a_long_readme_is_cut_to_its_share() {
        let fx = Fixture::new().await;
        fx.mock
            .put("o/one/README.md", &"x".repeat(MAX_CONTEXT_CHARS));
        fx.mock.put("o/two/README.md", "Short.");
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("proj")).await;

        let share = Budget::shared_by(2).total;
        let first = text(&context, "proj--one");
        assert!(first.chars().count() <= share, "{}", first.chars().count());
        assert!(first.ends_with(CUT_OFF_NOTE));
        assert_eq!(text(&context, "proj--two"), "## README.md\n\nShort.");
    }

    #[tokio::test]
    async fn one_repository_that_cannot_be_read_does_not_cost_the_project_the_others() {
        let fx = Fixture::new().await;
        fx.mock.put("o/one/README.md", "The first part's readme.");
        // `o/two` is not on the fake GitHub at all.
        let context = fx.context(ONE_HOUR);

        context.wait_until_ready(fx.product("proj")).await;

        let background = context.background(fx.product("proj")).expect("has text");
        assert!(background.contains("# Repository o/one: One"));
        assert!(background.contains("The first part's readme."));
        assert!(!background.contains("o/two"));
    }

    #[tokio::test]
    async fn a_project_is_ready_only_when_every_repository_is_and_a_text_is_kept_per_repository() {
        let fx = Fixture::new().await;
        fx.mock.put("o/one/README.md", "One.");
        fx.mock.put("o/two/README.md", "Two.");
        let context = fx.context(ONE_HOUR);

        assert_eq!(
            context.prepare(fx.product("proj")).await,
            Readiness::Building
        );
        context.wait_until_ready(fx.product("proj")).await;
        assert_eq!(context.prepare(fx.product("proj")).await, Readiness::Ready);

        // A restart reads back what each repository's build wrote, with no new build.
        let asked = fx.asked();
        let restarted = fx.context(ONE_HOUR);
        restarted.load(&fx.catalog).await;
        assert_eq!(text(&restarted, "proj--one"), "## README.md\n\nOne.");
        assert_eq!(text(&restarted, "proj--two"), "## README.md\n\nTwo.");
        assert_eq!(fx.asked(), asked);
    }

    #[tokio::test]
    async fn waiting_for_a_product_waits_for_a_build_that_has_marked_it_checked_but_is_still_writing()
     {
        // A build marks its text as checked before its files are written, and holds the slot's lock
        // until they are. Someone who starts waiting in between must still wait for the files.
        let fx = Fixture::new().await;
        let context = fx.context(ONE_HOUR);
        let product = fx.product("a");
        let slot = context.slot(&product.repositories[0].key);
        slot.defer(ONE_HOUR);
        let still_writing = Arc::clone(&slot.working).lock_owned().await;

        let early =
            tokio::time::timeout(Duration::from_millis(50), context.wait_until_ready(product))
                .await;
        assert!(early.is_err(), "it came back while the build was writing");

        drop(still_writing);
        tokio::time::timeout(Duration::from_secs(5), context.wait_until_ready(product))
            .await
            .expect("it comes back once the build is over");
    }

    #[tokio::test]
    async fn what_a_text_was_built_from_includes_the_budget_share() {
        let fx = Fixture::new().await;
        let context = fx.context(ONE_HOUR);
        let source = fx.product("a").repositories[0].source.clone();

        // Another share of the budget is another build for the same commit.
        assert_ne!(
            context.inputs(&source, Budget::shared_by(1)),
            context.inputs(&source, Budget::shared_by(2))
        );
    }

    #[tokio::test]
    async fn a_repository_that_is_not_read_is_never_asked_about_and_takes_no_share_of_the_budget() {
        let fx = Fixture::new().await;
        fx.mock.put("o/one/README.md", "The first part's readme.");
        let context = fx.context(ONE_HOUR);
        let project = fx.product("mixed");

        context.wait_until_ready(project).await;

        assert_eq!(
            fx.mock
                .requests()
                .iter()
                .filter(|r| r.contains("private"))
                .count(),
            0
        );
        // The one repository that is read has the whole budget, and no heading names a private one.
        let background = context.background(project).expect("has text");
        assert!(background.contains("# Repository o/one: One"));
        assert!(!background.contains("o/private"));
        assert_eq!(
            Budget::shared_by(project.read_repositories().count()),
            Budget::shared_by(1)
        );
    }
}
