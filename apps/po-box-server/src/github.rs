//! The two things the server asks GitHub for, and nothing else: which commit a public
//! repository's default branch is at, and that commit's source as one `.tar.gz`.
//!
//! The first is one small request to the API (`api.github.com`; 60 an hour are allowed without
//! signing in, and the server asks at most once per product per check interval). The second goes to
//! `codeload.github.com`, which is not rate limited like the API and answers with the whole
//! repository in a single response, instead of a request per file. The archive is asked for by the
//! commit's id, not by branch, so it is exactly the commit that was checked even when someone
//! pushes in between.
//!
//! This module only fetches. Unpacking is `archive`'s job and reading the source is `repomix`'s.

use std::{fmt, path::Path, time::Duration};

use reqwest::{Client, StatusCode, header::ACCEPT};
use tokio::io::AsyncWriteExt;
use url::Url;

use crate::config::GitHubConfig;

/// Asks the API for a commit's id alone, as text, instead of the commit's JSON.
const SHA_MEDIA_TYPE: &str = "application/vnd.github.sha";
/// GitHub's API turns away a request that does not say who sends it.
const USER_AGENT: &str = "po-box-server";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// The most of a repository's archive that is downloaded. The source of a product is far below
/// it; a repository over it holds data or binaries and is not summarised.
pub const MAX_ARCHIVE_BYTES: u64 = 50_000_000;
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
    #[error("the repository's archive is larger than {MAX_ARCHIVE_BYTES} bytes")]
    ArchiveTooLarge,
    #[error("the archive could not be written to disk: {0}")]
    Io(#[from] std::io::Error),
}

/// A commit id, checked to be hexadecimal so it is safe to put in an address and in a file name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitSha(String);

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

impl fmt::Display for CommitSha {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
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

/// Turns a response's status into the error it stands for, or `Ok` for a success.
fn check(status: StatusCode, segments: &[&str]) -> Result<(), GitHubError> {
    if status == StatusCode::NOT_FOUND {
        Err(GitHubError::NotFound)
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
    pub async fn head_sha(&self, repo: &str) -> Result<CommitSha, GitHubError> {
        let segments: Vec<&str> = std::iter::once("repos")
            .chain(repo.split('/'))
            .chain(["commits", "HEAD"])
            .collect();
        let response = self
            .http
            .get(endpoint(&self.api_base_url, &segments)?)
            .header(ACCEPT, SHA_MEDIA_TYPE)
            .send()
            .await?;
        check(response.status(), &segments)?;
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
        repo: &str,
        sha: &CommitSha,
        dest: &Path,
    ) -> Result<(), GitHubError> {
        let segments: Vec<&str> = repo.split('/').chain(["tar.gz", sha.as_str()]).collect();
        let mut response = self
            .http
            .get(endpoint(&self.archive_base_url, &segments)?)
            .send()
            .await?;
        check(response.status(), &segments)?;
        let mut file = tokio::fs::File::create(dest).await?;
        let mut written: u64 = 0;
        while let Some(chunk) = response.chunk().await? {
            written += chunk.len() as u64;
            if written > MAX_ARCHIVE_BYTES {
                return Err(GitHubError::ArchiveTooLarge);
            }
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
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
}
