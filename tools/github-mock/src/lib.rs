//! An in-memory stand-in for the two kinds of GitHub call `po-box-server` makes, for local
//! development and for that service's tests:
//!
//! - `GET /repos/{owner}/{repo}/commits/{ref}`, the shape of `api.github.com`'s answer when asked
//!   for `application/vnd.github.sha`: the commit id the default branch is at, as plain text;
//! - `GET /{owner}/{repo}/tar.gz/{sha}`, the shape of `codeload.github.com`: the repository's
//!   source at that commit as a `.tar.gz` whose entries sit in one wrapping folder,
//!   `{owner}-{repo}-{sha}/`.
//!
//! # What it does
//!
//! It holds files by `owner/repo/path`, from a folder laid out the same way ([`Mock::load_dir`],
//! which the binary uses) or from a test ([`Mock::put`]). A repository's commit id stands for its
//! files: every [`Mock::put`] or [`Mock::remove`] in it makes a new one, as a push would, so a test
//! changes a repository and the server sees a different commit. The archive is served only for the
//! commit the repository is at now, and `404` for any other, so a server that asked for the wrong
//! commit is caught. A repository the mock holds no file of is a `404` on both routes.
//!
//! A test can make the next requests fail with a status ([`Mock::fail_next_head`],
//! [`Mock::fail_next_archive`]) and hold the archive back, either until the test lets it go
//! ([`Mock::hold_archive`], [`Mock::release_archive`]: how a test keeps a download open while
//! another request arrives, without sleeping) or for a fixed time ([`Mock::set_archive_delay`],
//! which the binary uses so a person can watch a build). Every request is recorded
//! ([`Mock::requests`]; a commit check shows as `head:owner/repo` and a download as
//! `archive:owner/repo@sha`, counted by [`Mock::downloads`]), and the control route
//! `GET /__mock/requests` shows the same to a person.
//!
//! # What it is not
//!
//! It is not GitHub: it serves text only, has no branches, redirects, rate limits or size limits,
//! and does not authenticate, so it proves how the server builds the requests and handles the
//! answers, not how the real hosts behave under load. The commit ids are counters, not hashes of
//! the files. The fixtures are short invented texts, not copies of the real repositories.

use std::collections::{BTreeMap, VecDeque};
use std::io::{self, Write};
use std::path::Path as FsPath;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::{StatusCode, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use flate2::{Compression, write::GzEncoder};
use tar::{Builder, Header};
use tokio::sync::watch;

/// How an archive download shows in the request log, followed by `owner/repo@sha`.
const ARCHIVE_REQUEST_PREFIX: &str = "archive:";
const HEAD_REQUEST_PREFIX: &str = "head:";
const TEXT_PLAIN: &str = "text/plain; charset=utf-8";
const GZIP: &str = "application/gzip";
const NOT_FOUND_BODY: &str = "404: Not Found";
/// The file mode of every file in the archive.
const FILE_MODE: u32 = 0o644;
/// Commit ids are 40 hexadecimal digits, like git's.
const SHA_DIGITS: usize = 40;

/// Whether archive downloads may go ahead. Open unless a test holds them.
#[derive(Debug)]
struct Gate(watch::Sender<bool>);

impl Default for Gate {
    fn default() -> Self {
        Self(watch::channel(true).0)
    }
}

#[derive(Debug, Default)]
struct Inner {
    /// File text by `owner/repo/path`.
    files: BTreeMap<String, String>,
    /// How many times each `owner/repo` has changed; its commit id is made from it.
    revisions: BTreeMap<String, u64>,
    head_failures: VecDeque<u16>,
    /// Kept apart from `head_failures` so a test can fail the one without knowing in which order
    /// the two kinds of request come.
    archive_failures: VecDeque<u16>,
    archive_delay: Duration,
    archive_gate: Gate,
    requests: Vec<String>,
}

impl Inner {
    /// The commit id of `owner/repo`, or `None` when the mock holds no file of it.
    fn head_sha(&self, repo: &str) -> Option<String> {
        let prefix = format!("{repo}/");
        self.files
            .keys()
            .any(|key| key.starts_with(&prefix))
            .then(|| {
                let revision = self.revisions.get(repo).copied().unwrap_or_default();
                format!("{revision:0SHA_DIGITS$x}")
            })
    }

    fn changed(&mut self, key: &str) {
        let repo = key.splitn(3, '/').take(2).collect::<Vec<_>>().join("/");
        *self.revisions.entry(repo).or_default() += 1;
    }
}

/// A handle on the mock's state, for Rust tests and for the binary.
#[derive(Debug, Clone, Default)]
pub struct Mock(Arc<Mutex<Inner>>);

impl Mock {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Serves `text` at `owner/repo/path`, and moves the repository to a new commit.
    pub fn put(&self, key: &str, text: &str) {
        let mut inner = self.lock();
        inner.files.insert(key.to_owned(), text.to_owned());
        inner.changed(key);
    }

    /// Stops serving `owner/repo/path`, and moves the repository to a new commit.
    pub fn remove(&self, key: &str) {
        let mut inner = self.lock();
        inner.files.remove(key);
        inner.changed(key);
    }

    /// The commit id `owner/repo` is at, when the mock holds a file of it.
    #[must_use]
    pub fn head_sha(&self, repo: &str) -> Option<String> {
        self.lock().head_sha(repo)
    }

    /// Answers the next commit check with this status.
    pub fn fail_next_head(&self, status: u16) {
        self.lock().head_failures.push_back(status);
    }

    /// Answers the next archive download with this status.
    pub fn fail_next_archive(&self, status: u16) {
        self.lock().archive_failures.push_back(status);
    }

    /// Makes every archive download wait this long before it answers.
    pub fn set_archive_delay(&self, delay: Duration) {
        self.lock().archive_delay = delay;
    }

    /// Holds every archive download from now on, until [`Mock::release_archive`]. The request is
    /// recorded when it arrives, so a test can tell it is waiting.
    pub fn hold_archive(&self) {
        self.lock().archive_gate.0.send_replace(false);
    }

    /// Lets the archive downloads that were held, and later ones, go ahead.
    pub fn release_archive(&self) {
        self.lock().archive_gate.0.send_replace(true);
    }

    /// How many archive downloads have been asked for so far.
    #[must_use]
    pub fn downloads(&self) -> usize {
        self.lock()
            .requests
            .iter()
            .filter(|request| request.starts_with(ARCHIVE_REQUEST_PREFIX))
            .count()
    }

    /// Every request so far, oldest first: `head:owner/repo` for a commit check and
    /// `archive:owner/repo@sha` for a download.
    #[must_use]
    pub fn requests(&self) -> Vec<String> {
        self.lock().requests.clone()
    }

    /// Serves every UTF-8 file under `root`, keyed by its path relative to `root`.
    ///
    /// # Errors
    ///
    /// When `root` or a file in it cannot be read.
    pub fn load_dir(&self, root: &FsPath) -> io::Result<()> {
        self.load_from(root, root)
    }

    fn load_from(&self, root: &FsPath, dir: &FsPath) -> io::Result<()> {
        for entry in std::fs::read_dir(dir)? {
            let path = entry?.path();
            if path.is_dir() {
                self.load_from(root, &path)?;
            } else if let Ok(text) = std::fs::read_to_string(&path) {
                let relative = path.strip_prefix(root).map_err(io::Error::other)?;
                let key = relative
                    .components()
                    .map(|part| part.as_os_str().to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("/");
                self.put(&key, &text);
            }
        }
        Ok(())
    }
}

/// The mock's router and a handle on its state.
pub fn app() -> (Router, Mock) {
    let mock = Mock::default();
    let router = Router::new()
        .route("/repos/{owner}/{repo}/commits/{git_ref}", get(head))
        .route("/{owner}/{repo}/tar.gz/{sha}", get(archive))
        .route("/__mock/requests", get(list_requests))
        .with_state(mock.clone());
    (router, mock)
}

fn status_response(status: u16) -> Response {
    StatusCode::from_u16(status)
        .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
        .into_response()
}

fn not_found() -> Response {
    (
        StatusCode::NOT_FOUND,
        [(CONTENT_TYPE, TEXT_PLAIN)],
        NOT_FOUND_BODY,
    )
        .into_response()
}

/// The commit id of a repository. The `ref` in the path is ignored: the mock has one branch.
async fn head(
    State(mock): State<Mock>,
    Path((owner, repo, _git_ref)): Path<(String, String, String)>,
) -> Response {
    let repo = format!("{owner}/{repo}");
    let (failure, sha) = {
        let mut inner = mock.lock();
        inner.requests.push(format!("{HEAD_REQUEST_PREFIX}{repo}"));
        (inner.head_failures.pop_front(), inner.head_sha(&repo))
    };
    if let Some(status) = failure {
        return status_response(status);
    }
    sha.map_or_else(not_found, |sha| {
        (StatusCode::OK, [(CONTENT_TYPE, TEXT_PLAIN)], sha).into_response()
    })
}

/// The repository's files as a `.tar.gz`, in a wrapping folder named like codeload's.
fn tarball(inner: &Inner, repo: &str, sha: &str) -> io::Result<Vec<u8>> {
    let wrapper = format!("{}-{sha}", repo.replace('/', "-"));
    let prefix = format!("{repo}/");
    let mut builder = Builder::new(Vec::new());
    for (key, text) in &inner.files {
        let Some(path) = key.strip_prefix(&prefix) else {
            continue;
        };
        let mut header = Header::new_gnu();
        header.set_size(text.len() as u64);
        header.set_mode(FILE_MODE);
        builder.append_data(&mut header, format!("{wrapper}/{path}"), text.as_bytes())?;
    }
    let mut gzip = GzEncoder::new(Vec::new(), Compression::default());
    gzip.write_all(&builder.into_inner()?)?;
    gzip.finish()
}

/// The repository's source at its current commit. Any other commit is a `404`.
async fn archive(
    State(mock): State<Mock>,
    Path((owner, repo, sha)): Path<(String, String, String)>,
) -> Response {
    let repo = format!("{owner}/{repo}");
    let (failure, delay, mut gate, body) = {
        let mut inner = mock.lock();
        inner
            .requests
            .push(format!("{ARCHIVE_REQUEST_PREFIX}{repo}@{sha}"));
        let current = inner.head_sha(&repo).filter(|current| *current == sha);
        let body = current.map(|sha| tarball(&inner, &repo, &sha));
        (
            inner.archive_failures.pop_front(),
            inner.archive_delay,
            inner.archive_gate.0.subscribe(),
            body,
        )
    };
    // Waited for outside the lock, so other requests are answered meanwhile. A closed gate only
    // ends when the mock itself is dropped, which ends the wait as well.
    gate.wait_for(|open| *open).await.ok();
    if !delay.is_zero() {
        tokio::time::sleep(delay).await;
    }
    if let Some(status) = failure {
        return status_response(status);
    }
    match body {
        Some(Ok(bytes)) => (StatusCode::OK, [(CONTENT_TYPE, GZIP)], bytes).into_response(),
        Some(Err(_)) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        None => not_found(),
    }
}

async fn list_requests(State(mock): State<Mock>) -> Json<Vec<String>> {
    Json(mock.requests())
}

#[cfg(test)]
// A failed unwrap or expect in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use std::io::Read;

    use flate2::read::GzDecoder;
    use tar::Archive;

    use super::*;

    async fn start() -> (String, Mock) {
        let (router, mock) = app();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (base, mock)
    }

    async fn status_and_text(url: &str) -> (u16, String) {
        let response = reqwest::get(url).await.unwrap();
        (response.status().as_u16(), response.text().await.unwrap())
    }

    /// The `(path, text)` of every file in a `.tar.gz`.
    fn unpack(bytes: &[u8]) -> Vec<(String, String)> {
        let mut archive = Archive::new(GzDecoder::new(bytes));
        archive
            .entries()
            .unwrap()
            .map(|entry| {
                let mut entry = entry.unwrap();
                let path = entry.path().unwrap().to_string_lossy().into_owned();
                let mut text = String::new();
                entry.read_to_string(&mut text).unwrap();
                (path, text)
            })
            .collect()
    }

    #[tokio::test]
    async fn answers_the_commit_a_repository_is_at_as_plain_text() {
        let (base, mock) = start().await;
        mock.put("o/r/README.md", "hello");

        let (status, body) = status_and_text(&format!("{base}/repos/o/r/commits/HEAD")).await;

        assert_eq!(status, 200);
        assert_eq!(body, mock.head_sha("o/r").unwrap());
        assert_eq!(body.len(), SHA_DIGITS);
        assert_eq!(mock.requests(), ["head:o/r"]);
    }

    #[tokio::test]
    async fn a_change_to_a_repository_is_a_new_commit_and_only_for_that_repository() {
        let (_base, mock) = start().await;
        mock.put("o/r/README.md", "hello");
        mock.put("o/other/README.md", "elsewhere");
        let before = mock.head_sha("o/r").unwrap();
        let other = mock.head_sha("o/other").unwrap();

        mock.put("o/r/README.md", "hello again");

        assert_ne!(mock.head_sha("o/r").unwrap(), before);
        assert_eq!(mock.head_sha("o/other").unwrap(), other);
    }

    #[tokio::test]
    async fn a_repository_it_holds_nothing_of_is_a_404_on_both_routes() {
        let (base, _mock) = start().await;
        let sha = "0".repeat(SHA_DIGITS);

        assert_eq!(
            status_and_text(&format!("{base}/repos/o/none/commits/HEAD"))
                .await
                .0,
            404
        );
        assert_eq!(
            status_and_text(&format!("{base}/o/none/tar.gz/{sha}"))
                .await
                .0,
            404
        );
    }

    #[tokio::test]
    async fn the_archive_holds_the_files_in_a_wrapping_folder_named_like_codeloads() {
        let (base, mock) = start().await;
        mock.put("o/r/README.md", "hello");
        mock.put("o/r/src/a.py", "print(1)");
        mock.put("o/other/README.md", "not this repository");
        let sha = mock.head_sha("o/r").unwrap();

        let response = reqwest::get(format!("{base}/o/r/tar.gz/{sha}"))
            .await
            .unwrap();
        let bytes = response.bytes().await.unwrap();

        assert_eq!(
            unpack(&bytes),
            [
                (format!("o-r-{sha}/README.md"), "hello".to_owned()),
                (format!("o-r-{sha}/src/a.py"), "print(1)".to_owned()),
            ]
        );
        assert_eq!(mock.requests(), [format!("archive:o/r@{sha}")]);
    }

    #[tokio::test]
    async fn an_archive_for_a_commit_the_repository_is_no_longer_at_is_a_404() {
        let (base, mock) = start().await;
        mock.put("o/r/README.md", "hello");
        let old = mock.head_sha("o/r").unwrap();
        mock.put("o/r/README.md", "newer");

        assert_eq!(
            status_and_text(&format!("{base}/o/r/tar.gz/{old}")).await.0,
            404
        );
    }

    #[tokio::test]
    async fn a_queued_failure_answers_one_request_of_its_kind_and_leaves_the_other_kind_alone() {
        let (base, mock) = start().await;
        mock.put("o/r/a.md", "text");
        let sha = mock.head_sha("o/r").unwrap();
        mock.fail_next_archive(503);
        mock.fail_next_head(403);

        let head = format!("{base}/repos/o/r/commits/HEAD");
        let archive = format!("{base}/o/r/tar.gz/{sha}");
        assert_eq!(status_and_text(&archive).await.0, 503);
        assert_eq!(status_and_text(&archive).await.0, 200);
        assert_eq!(status_and_text(&head).await.0, 403);
        assert_eq!(status_and_text(&head).await.0, 200);
    }

    #[tokio::test]
    async fn a_held_archive_waits_for_the_release_and_downloads_are_counted() {
        let (base, mock) = start().await;
        mock.put("o/r/a.md", "text");
        let url = format!("{base}/o/r/tar.gz/{}", mock.head_sha("o/r").unwrap());
        mock.hold_archive();

        let download = tokio::spawn(async move { status_and_text(&url).await.0 });
        // The request arrives and is recorded, but is not answered.
        while mock.downloads() == 0 {
            tokio::task::yield_now().await;
        }
        assert!(!download.is_finished());
        mock.release_archive();

        assert_eq!(download.await.unwrap(), 200);
        assert_eq!(mock.downloads(), 1);
    }

    #[test]
    fn the_committed_fixtures_load() {
        let mock = Mock::default();
        let root = FsPath::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
        mock.load_dir(&root).expect("fixtures load");
        assert!(
            mock.lock()
                .files
                .contains_key("Health-RI/img2catalog/README.md")
        );
        assert!(mock.head_sha("Health-RI/img2catalog").is_some());
    }
}
