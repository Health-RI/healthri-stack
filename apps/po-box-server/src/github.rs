//! The two things the server asks GitHub for, and nothing else: which commit a public
//! repository's default branch is at, and that commit's source as one `.tar.gz`.
//!
//! The first is one small request to the API (`api.github.com`; 60 an hour are allowed without
//! signing in, and the server asks once per product per check interval, again only after a failure
//! and then no sooner than it was told to wait). The second goes to
//! `codeload.github.com`, which is not rate limited like the API and answers with the whole
//! repository in a single response, instead of a request per file. The archive is asked for by the
//! commit's id, not by branch, so it is exactly the commit that was checked even when someone
//! pushes in between.
//!
//! This module only fetches. Unpacking is `archive`'s job and reading the source is `repomix`'s.

use std::{
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use reqwest::{
    Client, StatusCode,
    header::{ACCEPT, HeaderMap, RETRY_AFTER},
};
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use url::Url;

use crate::{config::GitHubConfig, products::RepoName};

/// Asks the API for a commit's id alone, as text, instead of the commit's JSON.
const SHA_MEDIA_TYPE: &str = "application/vnd.github.sha";
/// GitHub's API turns away a request that does not say who sends it.
const USER_AGENT: &str = "po-box-server";
/// For the small commit-id request.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// For the archive, which is up to [`MAX_ARCHIVE_BYTES`] over a connection nobody promised is fast.
const ARCHIVE_TIMEOUT: Duration = Duration::from_secs(120);
/// The most of a repository's archive that is downloaded. The source of a product is far below
/// it; a repository over it holds data or binaries and is not summarised.
const MAX_ARCHIVE_BYTES: u64 = 50_000_000;
/// GitHub's rate-limit headers: how many requests are left, and when (Unix seconds) the count is
/// reset.
const RATE_LIMIT_REMAINING: &str = "x-ratelimit-remaining";
const RATE_LIMIT_RESET: &str = "x-ratelimit-reset";
/// Git object ids are 40 (SHA-1) or 64 (SHA-256) hexadecimal digits.
const SHA_LENGTHS: [usize; 2] = [40, 64];

#[derive(Debug, thiserror::Error)]
pub enum GitHubError {
    #[error("the request to GitHub failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("GitHub answered {path} with status {status}")]
    Status { path: String, status: u16 },
    #[error("GitHub has no such repository, or it is not public")]
    NotFound,
    #[error("the address of {0} is not valid")]
    Address(String),
    #[error("GitHub answered with something that is not a commit id")]
    NotACommit,
    #[error("the repository's archive is larger than {0} bytes")]
    ArchiveTooLarge(u64),
    #[error("GitHub's rate limit is used up{}", wait_note(*.retry_after))]
    RateLimited {
        /// How long GitHub said to wait, when it said.
        retry_after: Option<Duration>,
    },
    #[error("the archive could not be written to {}: {source}", .path.display())]
    Disk {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}

fn wait_note(wait: Option<Duration>) -> String {
    wait.map_or_else(String::new, |wait| {
        format!(" (asked to wait {} seconds)", wait.as_secs())
    })
}

impl GitHubError {
    /// How long GitHub asked to be left alone, when this is a rate limit that said so.
    #[must_use]
    pub const fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::RateLimited { retry_after } => *retry_after,
            _ => None,
        }
    }
}

/// A commit id, checked to be hexadecimal so it is safe to put in an address and in a file name.
/// Read back from a file it is checked again, so a damaged file cannot give one that is not.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String")]
pub struct CommitSha(String);

impl TryFrom<String> for CommitSha {
    type Error = GitHubError;

    fn try_from(text: String) -> Result<Self, GitHubError> {
        Self::parse(&text)
    }
}

impl CommitSha {
    /// Reads a commit id from text GitHub (or a file this server wrote) gave.
    ///
    /// # Errors
    ///
    /// [`GitHubError::NotACommit`] for anything but 40 or 64 hexadecimal digits, after trimming
    /// surrounding whitespace.
    pub fn parse(text: &str) -> Result<Self, GitHubError> {
        let text = text.trim();
        let valid =
            SHA_LENGTHS.contains(&text.len()) && text.bytes().all(|b| b.is_ascii_hexdigit());
        if valid {
            Ok(Self(text.to_ascii_lowercase()))
        } else {
            Err(GitHubError::NotACommit)
        }
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone)]
pub struct GitHub {
    http: Client,
    api_base_url: Url,
    archive_base_url: Url,
}

/// `base` with `segments` appended. Each segment is percent-encoded, never joined as text.
fn endpoint(base: &Url, segments: &[&str]) -> Result<Url, GitHubError> {
    let mut url = base.clone();
    url.path_segments_mut()
        .map_err(|()| GitHubError::Address(segments.join("/")))?
        .pop_if_empty()
        .extend(segments);
    Ok(url)
}

/// How long GitHub asked to wait, from its `Retry-After` (seconds) or, failing that, the time its
/// rate limit is reset (Unix seconds). `None` when it said neither.
fn rate_limit_wait(headers: &HeaderMap, now: SystemTime) -> Option<Duration> {
    let seconds =
        |name: &str| -> Option<u64> { headers.get(name)?.to_str().ok()?.trim().parse().ok() };
    if let Some(wait) = seconds(RETRY_AFTER.as_str()) {
        return Some(Duration::from_secs(wait));
    }
    let reset = Duration::from_secs(seconds(RATE_LIMIT_RESET)?);
    Some(reset.saturating_sub(now.duration_since(UNIX_EPOCH).unwrap_or_default()))
}

/// Whether a response is GitHub saying the rate limit is used up. It does so with 429, or with 403
/// and either no requests left or a `Retry-After` (the "secondary" limit).
fn is_rate_limited(status: StatusCode, headers: &HeaderMap) -> bool {
    status == StatusCode::TOO_MANY_REQUESTS
        || (status == StatusCode::FORBIDDEN
            && (headers.contains_key(RETRY_AFTER)
                || headers
                    .get(RATE_LIMIT_REMAINING)
                    .is_some_and(|left| left.as_bytes() == b"0")))
}

/// Turns a response's status into the error it stands for, or `Ok` for a success.
fn check(status: StatusCode, headers: &HeaderMap, segments: &[&str]) -> Result<(), GitHubError> {
    if status == StatusCode::NOT_FOUND {
        Err(GitHubError::NotFound)
    } else if is_rate_limited(status, headers) {
        Err(GitHubError::RateLimited {
            retry_after: rate_limit_wait(headers, SystemTime::now()),
        })
    } else if status.is_success() {
        Ok(())
    } else {
        Err(GitHubError::Status {
            path: segments.join("/"),
            status: status.as_u16(),
        })
    }
}

impl GitHub {
    /// # Errors
    ///
    /// When the HTTP client cannot be built.
    pub fn new(config: &GitHubConfig) -> reqwest::Result<Self> {
        Ok(Self {
            http: Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .user_agent(USER_AGENT)
                .build()?,
            api_base_url: config.api_base_url.clone(),
            archive_base_url: config.archive_base_url.clone(),
        })
    }

    /// The commit the repository's default branch is at.
    ///
    /// # Errors
    ///
    /// [`GitHubError::NotFound`] when there is no such public repository, and the other variants
    /// when GitHub cannot be reached or answers with something unexpected.
    pub async fn head_sha(&self, repo: &RepoName) -> Result<CommitSha, GitHubError> {
        let segments: Vec<&str> = std::iter::once("repos")
            .chain(repo.as_str().split('/'))
            .chain(["commits", "HEAD"])
            .collect();
        let response = self
            .http
            .get(endpoint(&self.api_base_url, &segments)?)
            .header(ACCEPT, SHA_MEDIA_TYPE)
            .send()
            .await?;
        check(response.status(), response.headers(), &segments)?;
        CommitSha::parse(&response.text().await?)
    }

    /// Downloads the repository's source at `sha` as a `.tar.gz` into the file `dest`, never more
    /// than [`MAX_ARCHIVE_BYTES`].
    ///
    /// # Errors
    ///
    /// [`GitHubError::ArchiveTooLarge`] when the archive is over the limit (what was written is
    /// left for the caller's scratch folder to remove), and the other variants as for
    /// [`GitHub::head_sha`].
    pub async fn download_archive(
        &self,
        repo: &RepoName,
        sha: &CommitSha,
        dest: &Path,
    ) -> Result<(), GitHubError> {
        self.download_archive_within(repo, sha, dest, MAX_ARCHIVE_BYTES)
            .await
    }

    async fn download_archive_within(
        &self,
        repo: &RepoName,
        sha: &CommitSha,
        dest: &Path,
        max_bytes: u64,
    ) -> Result<(), GitHubError> {
        let segments: Vec<&str> = repo
            .as_str()
            .split('/')
            .chain(["tar.gz", sha.as_str()])
            .collect();
        let mut response = self
            .http
            .get(endpoint(&self.archive_base_url, &segments)?)
            .timeout(ARCHIVE_TIMEOUT)
            .send()
            .await?;
        check(response.status(), response.headers(), &segments)?;
        let disk = |source| GitHubError::Disk {
            path: dest.to_owned(),
            source,
        };
        let mut file = tokio::fs::File::create(dest).await.map_err(disk)?;
        let mut written: u64 = 0;
        while let Some(chunk) = response.chunk().await? {
            written += chunk.len() as u64;
            if written > max_bytes {
                return Err(GitHubError::ArchiveTooLarge(max_bytes));
            }
            file.write_all(&chunk).await.map_err(disk)?;
        }
        file.flush().await.map_err(disk)?;
        Ok(())
    }
}

#[cfg(test)]
// A failed unwrap in a test is the test failing, which is the point.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const SHA: &str = "098ab4da03450d7d907eacab287a0a22378a6ba3";

    #[test]
    fn a_commit_id_is_forty_or_sixty_four_hex_digits() {
        assert_eq!(CommitSha::parse(&format!("{SHA}\n")).unwrap().as_str(), SHA);
        assert!(CommitSha::parse(&"a".repeat(64)).is_ok());
    }

    #[test]
    fn anything_else_is_not_a_commit_id() {
        // A path in the id would reach the address and the file name it is used in.
        let too_short = &SHA[..39];
        let one_too_many = format!("{SHA}a");
        let not_hex = "g".repeat(40);
        for text in [
            "",
            "main",
            "../../etc/passwd",
            too_short,
            &one_too_many,
            &not_hex,
        ] {
            assert!(
                matches!(CommitSha::parse(text), Err(GitHubError::NotACommit)),
                "{text:?}"
            );
        }
    }

    #[test]
    fn an_address_is_built_from_segments_so_a_name_cannot_add_a_query() {
        let base = Url::parse("http://host/").unwrap();
        let url = endpoint(&base, &["repos", "o", "r?x=1#y"]).unwrap();
        assert_eq!(url.path(), "/repos/o/r%3Fx=1%23y");
        assert_eq!(url.query(), None);
    }

    use axum::{Router, http::StatusCode as Status, response::IntoResponse};

    use crate::config::GitHubConfig;

    /// A GitHub client talking to a local server that answers every path with `answer`.
    async fn client_of<R>(answer: impl Fn() -> R + Clone + Send + Sync + 'static) -> GitHub
    where
        R: IntoResponse + 'static,
    {
        let router = Router::new().fallback(move || {
            let answer = answer.clone();
            async move { answer() }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        GitHub::new(&GitHubConfig {
            api_base_url: url.clone(),
            archive_base_url: url,
        })
        .unwrap()
    }

    fn repo() -> RepoName {
        RepoName::try_from("o/r".to_owned()).unwrap()
    }

    fn sha() -> CommitSha {
        CommitSha::parse(SHA).unwrap()
    }

    #[tokio::test]
    async fn the_commit_id_is_read_from_the_answer() {
        let github = client_of(|| SHA).await;

        assert_eq!(github.head_sha(&repo()).await.unwrap().as_str(), SHA);
    }

    #[tokio::test]
    async fn an_html_page_where_a_commit_id_was_expected_is_not_a_commit() {
        // A captive portal or an error page that answers 200.
        let github = client_of(|| "<html>Sign in to continue</html>").await;

        assert!(matches!(
            github.head_sha(&repo()).await,
            Err(GitHubError::NotACommit)
        ));
    }

    #[tokio::test]
    async fn a_repository_that_is_not_there_is_not_found() {
        let github = client_of(|| Status::NOT_FOUND).await;

        assert!(matches!(
            github.head_sha(&repo()).await,
            Err(GitHubError::NotFound)
        ));
    }

    #[tokio::test]
    async fn a_server_error_is_a_status_error_naming_the_path_asked() {
        let github = client_of(|| Status::BAD_GATEWAY).await;

        let error = github.head_sha(&repo()).await.unwrap_err();

        assert!(
            matches!(&error, GitHubError::Status { path, status: 502 } if path == "repos/o/r/commits/HEAD"),
            "{error:?}"
        );
    }

    #[tokio::test]
    async fn a_used_up_rate_limit_is_told_apart_and_carries_how_long_to_wait() {
        let github = client_of(|| {
            (
                Status::FORBIDDEN,
                [("x-ratelimit-remaining", "0"), ("retry-after", "90")],
                "API rate limit exceeded",
            )
        })
        .await;

        let error = github.head_sha(&repo()).await.unwrap_err();

        assert_eq!(error.retry_after(), Some(Duration::from_secs(90)));
        assert!(matches!(error, GitHubError::RateLimited { .. }));
    }

    #[tokio::test]
    async fn a_forbidden_that_is_not_about_the_rate_limit_is_an_ordinary_status_error() {
        let github = client_of(|| Status::FORBIDDEN).await;

        assert!(matches!(
            github.head_sha(&repo()).await,
            Err(GitHubError::Status { status: 403, .. })
        ));
    }

    #[test]
    fn the_wait_comes_from_retry_after_or_else_from_the_time_the_limit_resets() {
        let now = UNIX_EPOCH + Duration::from_secs(1_000);
        let mut headers = HeaderMap::new();
        assert_eq!(rate_limit_wait(&headers, now), None);

        headers.insert(RATE_LIMIT_RESET, "1060".parse().unwrap());
        assert_eq!(
            rate_limit_wait(&headers, now),
            Some(Duration::from_secs(60))
        );
        // A reset in the past is no wait at all, not an underflow.
        headers.insert(RATE_LIMIT_RESET, "900".parse().unwrap());
        assert_eq!(rate_limit_wait(&headers, now), Some(Duration::ZERO));

        headers.insert(RETRY_AFTER, "30".parse().unwrap());
        assert_eq!(
            rate_limit_wait(&headers, now),
            Some(Duration::from_secs(30))
        );
    }

    #[tokio::test]
    async fn an_archive_larger_than_the_limit_is_stopped_while_it_downloads() {
        let github = client_of(|| "x".repeat(10_000)).await;
        let dir = tempfile::tempdir().unwrap();

        let result = github
            .download_archive_within(&repo(), &sha(), &dir.path().join("a.tar.gz"), 5_000)
            .await;

        assert!(matches!(result, Err(GitHubError::ArchiveTooLarge(5_000))));
    }

    #[tokio::test]
    async fn an_archive_within_the_limit_is_written_whole() {
        let github = client_of(|| "x".repeat(10_000)).await;
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("a.tar.gz");

        github
            .download_archive(&repo(), &sha(), &dest)
            .await
            .unwrap();

        assert_eq!(std::fs::metadata(dest).unwrap().len(), 10_000);
    }

    #[tokio::test]
    async fn an_archive_that_cannot_be_written_is_a_disk_error_that_names_the_file() {
        let github = client_of(|| "x").await;
        let dest = tempfile::tempdir().unwrap().path().join("gone/a.tar.gz");

        let error = github
            .download_archive(&repo(), &sha(), &dest)
            .await
            .unwrap_err();

        assert!(
            matches!(&error, GitHubError::Disk { path, .. } if *path == dest),
            "{error:?}"
        );
    }
}
