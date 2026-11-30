//! An in-memory stand-in for the two kinds of GitHub call `po-box-server` makes, for local
//! development and for that service's tests:
//!
//! - `GET /{owner}/{repo}/HEAD/{path}`, the shape of `raw.githubusercontent.com`, which serves a
//!   file of a public repository's default branch;
//! - `GET /repos/{owner}/{repo}/git/trees/{ref}`, the shape of `api.github.com`'s answer with the
//!   list of every file in a repository.
//!
//! # What it does
//!
//! Answers `200` with the file's text for a path it holds, and `404` for any other, as the real
//! host does. The file list is built from the same files, each with its size, and a repository the
//! mock holds no file of is a `404`. Files come from a folder laid out as `<owner>/<repo>/<path>`
//! ([`Mock::load_dir`], which the binary uses) or from a test ([`Mock::put`]). A test can also make
//! the next requests fail with a status ([`Mock::fail_next`], and [`Mock::fail_next_tree`] for the
//! file list). Every requested path is recorded ([`Mock::requests`]; a file list shows as
//! `tree:owner/repo`), and the control route `GET /__mock/requests` shows the same to a person.
//!
//! # What it is not
//!
//! It is not GitHub: it serves text only, has no branches, redirects, rate limits or size limits,
//! and does not authenticate, so it proves how the server builds the request and handles an
//! answer, not how the real host behaves under load. Its file list is always complete and never
//! says `truncated`, and ignores the `ref` and `recursive` it is given. The fixtures are short
//! invented texts, not copies of the real repositories.

use std::collections::{BTreeMap, VecDeque};
use std::io;
use std::path::Path as FsPath;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::extract::{Path, State};
use axum::http::{StatusCode, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{Value, json};

const TEXT_PLAIN: &str = "text/plain; charset=utf-8";
const NOT_FOUND_BODY: &str = "404: Not Found";
/// What GitHub calls a file (as against a folder) in a file list.
const TREE_BLOB: &str = "blob";
/// The mock has no commits; this stands in for the tree's id.
const TREE_SHA: &str = "mock";

#[derive(Debug, Default)]
struct Inner {
    /// File text by `owner/repo/path`.
    files: BTreeMap<String, String>,
    failures: VecDeque<u16>,
    /// Statuses for the next file lists, kept apart from `failures` so a test can fail the one
    /// without knowing in which order the two kinds of request come.
    tree_failures: VecDeque<u16>,
    requests: Vec<String>,
}

/// A handle on the mock's state, for Rust tests and for the binary.
#[derive(Debug, Clone, Default)]
pub struct Mock(Arc<Mutex<Inner>>);

impl Mock {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Serves `text` at `owner/repo/path`.
    pub fn put(&self, key: &str, text: &str) {
        self.lock().files.insert(key.to_owned(), text.to_owned());
    }

    /// Stops serving `owner/repo/path`, so it answers `404`.
    pub fn remove(&self, key: &str) {
        self.lock().files.remove(key);
    }

    /// Answers the next request with this status instead of the file.
    pub fn fail_next(&self, status: u16) {
        self.lock().failures.push_back(status);
    }

    /// Answers the next request for a repository's file list with this status.
    pub fn fail_next_tree(&self, status: u16) {
        self.lock().tree_failures.push_back(status);
    }

    /// Every path requested so far, as `owner/repo/path` (`tree:owner/repo` for a file list),
    /// oldest first.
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
        .route("/{owner}/{repo}/HEAD/{*path}", get(raw))
        .route("/repos/{owner}/{repo}/git/trees/{git_ref}", get(git_tree))
        .route("/__mock/requests", get(list_requests))
        .with_state(mock.clone());
    (router, mock)
}

async fn raw(
    State(mock): State<Mock>,
    Path((owner, repo, path)): Path<(String, String, String)>,
) -> Response {
    let key = format!("{owner}/{repo}/{path}");
    let (failure, text) = {
        let mut inner = mock.lock();
        inner.requests.push(key.clone());
        (inner.failures.pop_front(), inner.files.get(&key).cloned())
    };
    if let Some(status) = failure {
        return StatusCode::from_u16(status)
            .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
            .into_response();
    }
    let (status, body) = text.map_or_else(
        || (StatusCode::NOT_FOUND, NOT_FOUND_BODY.to_owned()),
        |text| (StatusCode::OK, text),
    );
    (status, [(CONTENT_TYPE, TEXT_PLAIN)], body).into_response()
}

/// The list of every file of a repository, built from the files held under `owner/repo/`. The
/// `ref` in the path is ignored: the mock has one branch.
async fn git_tree(
    State(mock): State<Mock>,
    Path((owner, repo, _git_ref)): Path<(String, String, String)>,
) -> Response {
    let prefix = format!("{owner}/{repo}/");
    let (failure, entries) = {
        let mut inner = mock.lock();
        inner.requests.push(format!("tree:{owner}/{repo}"));
        let entries: Vec<Value> = inner
            .files
            .iter()
            .filter_map(|(key, text)| {
                key.strip_prefix(&prefix)
                    .map(|path| json!({ "path": path, "type": TREE_BLOB, "size": text.len() }))
            })
            .collect();
        (inner.tree_failures.pop_front(), entries)
    };
    if let Some(status) = failure {
        return StatusCode::from_u16(status)
            .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
            .into_response();
    }
    if entries.is_empty() {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "message": "Not Found" })),
        )
            .into_response();
    }
    Json(json!({ "sha": TREE_SHA, "tree": entries, "truncated": false })).into_response()
}

async fn list_requests(State(mock): State<Mock>) -> Json<Vec<String>> {
    Json(mock.requests())
}

#[cfg(test)]
// A failed unwrap or expect in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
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

    #[tokio::test]
    async fn serves_a_file_it_holds_and_404s_any_other() {
        let (base, mock) = start().await;
        mock.put("o/r/README.md", "hello");
        assert_eq!(
            status_and_text(&format!("{base}/o/r/HEAD/README.md")).await,
            (200, "hello".to_owned())
        );
        assert_eq!(
            status_and_text(&format!("{base}/o/r/HEAD/CHANGELOG.md"))
                .await
                .0,
            404
        );
        assert_eq!(mock.requests(), ["o/r/README.md", "o/r/CHANGELOG.md"]);
    }

    #[tokio::test]
    async fn a_queued_failure_answers_one_request() {
        let (base, mock) = start().await;
        mock.put("o/r/a.md", "text");
        mock.fail_next(503);
        assert_eq!(
            status_and_text(&format!("{base}/o/r/HEAD/a.md")).await.0,
            503
        );
        assert_eq!(
            status_and_text(&format!("{base}/o/r/HEAD/a.md")).await.0,
            200
        );
    }

    #[tokio::test]
    async fn lists_the_files_of_a_repository_with_their_sizes() {
        let (base, mock) = start().await;
        mock.put("o/r/README.md", "hello");
        mock.put("o/r/src/a.py", "print(1)");
        mock.put("o/other/README.md", "not this repository");

        let response = reqwest::get(format!("{base}/repos/o/r/git/trees/HEAD?recursive=1"))
            .await
            .unwrap();
        let body: Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();

        assert_eq!(body["truncated"], false);
        assert_eq!(
            body["tree"],
            json!([
                { "path": "README.md", "type": "blob", "size": 5 },
                { "path": "src/a.py", "type": "blob", "size": 8 },
            ])
        );
        assert_eq!(mock.requests(), ["tree:o/r"]);
    }

    #[tokio::test]
    async fn a_repository_it_holds_nothing_of_has_no_file_list() {
        let (base, _mock) = start().await;
        let status = reqwest::get(format!("{base}/repos/o/nothing/git/trees/HEAD"))
            .await
            .unwrap()
            .status();
        assert_eq!(status.as_u16(), 404);
    }

    #[tokio::test]
    async fn a_queued_tree_failure_answers_one_file_list_and_leaves_files_alone() {
        let (base, mock) = start().await;
        mock.put("o/r/a.md", "text");
        mock.fail_next_tree(403);
        assert_eq!(
            status_and_text(&format!("{base}/o/r/HEAD/a.md")).await.0,
            200
        );
        let tree_url = format!("{base}/repos/o/r/git/trees/HEAD");
        assert_eq!(status_and_text(&tree_url).await.0, 403);
        assert_eq!(status_and_text(&tree_url).await.0, 200);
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
    }
}
