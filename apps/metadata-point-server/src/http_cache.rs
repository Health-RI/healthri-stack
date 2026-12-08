//! Validators for a resource, so a client that keeps a copy (a harvester crawling on a schedule)
//! can ask "has this changed?" and get a bodyless `304 Not Modified` instead of the whole record.
//!
//! The validator is the resource's `updated_at`, which every save moves, so an `ETag` made of it (and
//! `Last-Modified`) changes exactly when the record does. It also names the representation asked
//! for (the `Accept` header): the same record is answered as JSON or as Turtle, and a cache that
//! was told the JSON is still current must not be handed it for a request for Turtle. Weak, because
//! equal representations are equal in meaning, not promised byte for byte.

use axum::http::header::{ACCEPT, CACHE_CONTROL, ETAG, IF_NONE_MATCH, LAST_MODIFIED, VARY};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Utc};

/// How a cache may keep an answer: only for the one signed-in person, and only after asking.
const CACHE_POLICY: &str = "private, no-cache";

/// What the answer depends on besides the address.
const VARY_ON: &str = "Accept, Authorization";

/// `Last-Modified`'s date format (an HTTP date, always GMT).
const HTTP_DATE: &str = "%a, %d %b %Y %H:%M:%S GMT";

/// A small, stable hash of `text` (FNV-1a), so the same `Accept` gives the same `ETag` across
/// requests and restarts.
fn fingerprint(text: &str) -> u64 {
    const OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0100_0000_01b3;
    text.bytes().fold(OFFSET, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(PRIME)
    })
}

/// The `Accept` header of a request as text, empty when there is none.
#[must_use]
pub fn accept_of(headers: &HeaderMap) -> &str {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
}

/// The weak `ETag` of a resource last changed at `updated_at`, as answered for `accept`.
#[must_use]
pub fn weak_etag(updated_at: DateTime<Utc>, accept: &str) -> String {
    format!(
        "W/\"{}-{:x}\"",
        updated_at.timestamp_micros(),
        fingerprint(accept)
    )
}

/// Whether the request's `If-None-Match` already names `etag` (or anything: `*`), so the client's
/// copy is current. Compared weakly, as the standard has it for this header.
#[must_use]
pub fn client_copy_is_current(headers: &HeaderMap, etag: &str) -> bool {
    let strip = |tag: &str| tag.trim().trim_start_matches("W/").to_owned();
    headers
        .get(IF_NONE_MATCH)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(',')
                .any(|candidate| candidate.trim() == "*" || strip(candidate) == strip(etag))
        })
}

/// Adds the validators to `response`.
#[must_use]
pub fn with_validators(mut response: Response, etag: &str, updated_at: DateTime<Utc>) -> Response {
    let headers = response.headers_mut();
    if let Ok(value) = HeaderValue::from_str(etag) {
        headers.insert(ETAG, value);
    }
    if let Ok(value) = HeaderValue::from_str(&updated_at.format(HTTP_DATE).to_string()) {
        headers.insert(LAST_MODIFIED, value);
    }
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(CACHE_POLICY));
    headers.insert(VARY, HeaderValue::from_static(VARY_ON));
    response
}

/// The bodyless answer for a client whose copy is current.
#[must_use]
pub fn not_modified(etag: &str, updated_at: DateTime<Utc>) -> Response {
    with_validators(StatusCode::NOT_MODIFIED.into_response(), etag, updated_at)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use axum::http::HeaderValue;
    use chrono::TimeZone;

    use super::*;

    fn at() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 13, 12, 30, 5)
            .single()
            .expect("a date")
    }

    fn headers_with(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            IF_NONE_MATCH,
            HeaderValue::from_str(value).expect("a header"),
        );
        headers
    }

    const JSON: &str = "application/json";

    #[test]
    fn the_etag_changes_when_the_record_does() {
        let later = at() + chrono::Duration::microseconds(1);
        assert_ne!(weak_etag(at(), JSON), weak_etag(later, JSON));
        assert_eq!(weak_etag(at(), JSON), weak_etag(at(), JSON));
    }

    #[test]
    fn the_etag_names_the_representation_asked_for() {
        assert_ne!(weak_etag(at(), JSON), weak_etag(at(), "text/turtle"));
    }

    #[test]
    fn a_client_that_names_the_current_etag_has_the_current_copy() {
        let etag = weak_etag(at(), JSON);
        assert!(client_copy_is_current(&headers_with(&etag), &etag));
        assert!(client_copy_is_current(&headers_with("*"), &etag));
        assert!(client_copy_is_current(
            &headers_with(&format!("W/\"1\", {etag}")),
            &etag
        ));
    }

    #[test]
    fn strong_and_weak_forms_of_the_same_tag_match() {
        let etag = weak_etag(at(), JSON);
        let strong = etag.trim_start_matches("W/").to_owned();
        assert!(client_copy_is_current(&headers_with(&strong), &etag));
    }

    #[test]
    fn an_old_or_missing_etag_is_not_current() {
        let etag = weak_etag(at(), JSON);
        assert!(!client_copy_is_current(&headers_with("W/\"1\""), &etag));
        assert!(!client_copy_is_current(&HeaderMap::new(), &etag));
    }

    #[test]
    fn the_copy_of_another_representation_is_not_current() {
        let json = weak_etag(at(), JSON);
        let turtle = weak_etag(at(), "text/turtle");
        assert!(!client_copy_is_current(&headers_with(&json), &turtle));
    }

    #[test]
    fn the_validators_say_when_and_how_to_keep_the_answer() {
        let etag = weak_etag(at(), JSON);
        let response = not_modified(&etag, at());
        assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
        let value = |name| {
            response
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned)
        };
        assert_eq!(
            value(LAST_MODIFIED).as_deref(),
            Some("Fri, 13 Nov 2026 12:30:05 GMT")
        );
        assert_eq!(value(CACHE_CONTROL).as_deref(), Some("private, no-cache"));
        assert!(value(VARY).is_some_and(|vary| vary.contains("Accept")));
        assert_eq!(value(ETAG), Some(etag));
    }
}
