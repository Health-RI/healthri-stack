//! The documents a requester attaches to a request, and the limits on them.
//!
//! The limits are named constants here and enforced by the handlers before a file is accepted
//! (see [`crate::attachments`]); `data-request-client` repeats them only to refuse a bad choice
//! early, and the server is what actually decides.

use axum::body::Bytes;
use futures_util::{Stream, StreamExt};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// The largest file accepted: 25 MiB, comfortably under the 128 MiB a Dataverse file column holds
/// by default, and large enough for a protocol or a data management plan.
pub const MAX_ATTACHMENT_BYTES: usize = 25 * 1024 * 1024;

/// The document types accepted, by exact media type: PDF, Word (current and legacy), `OpenDocument`
/// text, and plain text. Nothing a browser would run or render as a page.
pub const ALLOWED_MEDIA_TYPES: [&str; 5] = [
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword",
    "application/vnd.oasis.opendocument.text",
    "text/plain",
];

/// The longest file name kept.
const MAX_FILE_NAME_CHARS: usize = 120;

/// Which document of a request a file is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AttachmentKind {
    /// Institute or ethics committee approvals and statements.
    Approvals,
    ResearchProposal,
    /// The data management plan.
    Dmp,
}

/// An attached file, as listed on a request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct AttachmentInfo {
    pub kind: AttachmentKind,
    pub file_name: String,
}

/// `true` for an accepted media type, ignoring parameters (`text/plain; charset=utf-8`).
#[must_use]
pub fn is_allowed_media_type(content_type: &str) -> bool {
    let essence = content_type.split(';').next().unwrap_or_default().trim();
    ALLOWED_MEDIA_TYPES
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(essence))
}

/// A file name that is safe to store, send in a header and put back in a download.
///
/// Its letters, digits and ` .-_()` are kept and anything else (path separators, control characters, quotes,
/// non-ASCII) becomes `_`. `None` if nothing usable is left.
#[must_use]
pub fn sanitize_file_name(name: &str) -> Option<String> {
    let cleaned: String = name
        .chars()
        .take(MAX_FILE_NAME_CHARS)
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '-' | '_' | '(' | ')') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').to_owned();
    (!cleaned.is_empty() && cleaned.chars().any(|c| c.is_ascii_alphanumeric())).then_some(cleaned)
}

/// The file was larger than it said, or than is allowed.
#[derive(Debug, thiserror::Error)]
#[error("the file is larger than the {MAX_ATTACHMENT_BYTES} byte limit")]
pub struct TooLarge;

/// Passes a stream on until more than `limit` bytes have gone through, then fails it.
///
/// This is the second check on size: the `Content-Length` a client sends is checked first, but a client can
/// say one thing and send another.
pub fn limited<S, E>(
    stream: S,
    limit: usize,
) -> impl Stream<Item = Result<Bytes, std::io::Error>> + Send
where
    S: Stream<Item = Result<Bytes, E>> + Send,
    E: std::error::Error + Send + Sync + 'static,
{
    stream.scan(0_usize, move |seen, chunk| {
        let outcome = match chunk {
            Ok(bytes) => {
                *seen += bytes.len();
                if *seen > limit {
                    Err(std::io::Error::other(TooLarge))
                } else {
                    Ok(bytes)
                }
            }
            Err(error) => Err(std::io::Error::other(error)),
        };
        std::future::ready(Some(outcome))
    })
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use futures_util::stream;

    #[test]
    fn accepts_documents_and_ignores_media_type_parameters() {
        assert!(is_allowed_media_type("application/pdf"));
        assert!(is_allowed_media_type("text/plain; charset=utf-8"));
        assert!(is_allowed_media_type("APPLICATION/PDF"));
    }

    #[test]
    fn refuses_anything_a_browser_could_run_or_render() {
        for bad in [
            "text/html",
            "image/svg+xml",
            "application/javascript",
            "application/octet-stream",
            "",
            "application/pdfx",
        ] {
            assert!(!is_allowed_media_type(bad), "{bad}");
        }
    }

    #[test]
    fn keeps_a_plain_name_and_replaces_what_is_not_safe() {
        assert_eq!(
            sanitize_file_name("plan v2 (final).pdf").as_deref(),
            Some("plan v2 (final).pdf")
        );
        assert_eq!(
            sanitize_file_name("../../etc/passwd").as_deref(),
            Some("_.._etc_passwd")
        );
        assert_eq!(
            sanitize_file_name("a\"b\r\nc.pdf").as_deref(),
            Some("a_b__c.pdf")
        );
        assert_eq!(
            sanitize_file_name("résumé.pdf").as_deref(),
            Some("r_sum_.pdf")
        );
    }

    #[test]
    fn refuses_a_name_with_nothing_usable_in_it() {
        for bad in ["", "   ", "...", "///", "日本語"] {
            assert_eq!(sanitize_file_name(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_long_name_is_cut_not_refused() {
        let name = sanitize_file_name(&"a".repeat(500)).unwrap();
        assert_eq!(name.len(), MAX_FILE_NAME_CHARS);
    }

    async fn collect(chunks: Vec<&'static [u8]>, limit: usize) -> Vec<Result<usize, String>> {
        let source = stream::iter(
            chunks
                .into_iter()
                .map(|chunk| Ok::<_, std::io::Error>(Bytes::from_static(chunk))),
        );
        limited(source, limit)
            .map(|item| {
                item.map(|bytes| bytes.len())
                    .map_err(|error| error.to_string())
            })
            .collect()
            .await
    }

    #[tokio::test]
    async fn a_stream_within_the_limit_passes_untouched() {
        assert_eq!(collect(vec![b"abc", b"de"], 5).await, vec![Ok(3), Ok(2)]);
    }

    #[tokio::test]
    async fn a_stream_over_the_limit_fails_at_the_chunk_that_crosses_it() {
        let results = collect(vec![b"abc", b"de", b"f"], 5).await;
        assert_eq!(results[0], Ok(3));
        assert_eq!(results[1], Ok(2));
        assert!(results[2].is_err());
    }
}
