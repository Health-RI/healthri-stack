//! Shared `Accept`-header content negotiation for endpoints that can return either a JSON
//! metadata DTO or an RDF serialization of a stored document.
//!
//! Mirrors the reference FAIR Data Point's split between its JSON and RDF-serialization response
//! mappings. Generic over the caller's own error type so both `fair-data-point-server` and
//! `federated-catalog-server` can share this without either depending on the other's `AppError`. Has no
//! DCAT-specific content of its own — it's plain HTTP content negotiation, which is why it's a
//! separate crate from `dcat` rather than a module inside it.

use axum::Json;
use axum::http::HeaderMap;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

/// The concrete RDF media types [`shacl_validation::negotiate_rdf`] actually offers, matched as
/// an allowlist rather than "everything except `application/json`".
///
/// An earlier version of this excluded only the literal `application/json` entry and treated
/// every other listed type as an affirmative request for RDF, which broke on a real browser: a
/// plain `fetch()`/XHR call that sets no explicit `Accept` header (every "give me the JSON
/// summary" call this server's own Angular clients make) gets Chrome's default `Accept:
/// application/json, text/plain, */*` — and `oxrdfio::RdfFormat::from_media_type` treats bare
/// `text/plain` as a legacy alias for N-Triples, so that default header silently negotiated
/// N-Triples RDF instead of falling back to JSON. Caught via a live Playwright browser session,
/// not curl or a hand-written unit test — neither sends a real browser's default `Accept`
/// header. An allowlist of the formats we actually document supporting isn't vulnerable to a
/// library alias like that one resurfacing the same failure mode for some other
/// generic-sounding media type later.
///
/// `pub` so `fair-data-point-server`'s `sparql.rs` can fold this list into its own allowlist —
/// `sparesults::QueryResultsFormat::from_media_type` has the identical `text/plain` legacy-alias
/// trap (to CSV, there), so that endpoint needs the same fix and shouldn't hand-maintain a
/// second copy of the RDF-format half of its own allowlist.
pub const RDF_MEDIA_TYPES: &[&str] = &[
    "text/turtle",
    "application/rdf+xml",
    "application/ld+json",
    "application/n-triples",
    "application/n-quads",
    "application/trig",
    "text/n3",
];

/// Splits the `Accept` header into an ordered list of media types, most preferred first,
/// keeping only entries this server recognizes as an actual RDF format request (see
/// [`RDF_MEDIA_TYPES`]). This is a simple first-listed-first-matched preference order, not full
/// RFC 9110 quality-value negotiation.
fn accepted_rdf_media_types(headers: &HeaderMap) -> Vec<&str> {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .map(|value| {
            value
                .split(',')
                .map(str::trim)
                .filter(|media_type| {
                    let base = media_type.split(';').next().unwrap_or("").trim();
                    RDF_MEDIA_TYPES
                        .iter()
                        .any(|rdf_type| base.eq_ignore_ascii_case(rdf_type))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Negotiates between an endpoint's raw RDF document and its JSON summary DTO.
///
/// Turtle, N-Triples, N-Quads, `TriG`, RDF/XML, JSON-LD, and N3 are all recognized (via
/// [`shacl_validation::negotiate_rdf`]); anything else — no `Accept` header, `*/*`, or an
/// explicit `application/json` — falls back to `to_json()`.
///
/// # Errors
///
/// Propagates whatever `corrupt` maps a [`shacl_validation::ShaclError`] to, if `turtle`
/// unexpectedly fails to reparse into the negotiated format.
pub fn negotiate<T: Serialize, E>(
    headers: &HeaderMap,
    turtle: &str,
    to_json: impl FnOnce() -> T,
    corrupt: impl FnOnce(shacl_validation::ShaclError) -> E,
) -> Result<Response, E> {
    let accepted = accepted_rdf_media_types(headers);
    match shacl_validation::negotiate_rdf(turtle, &accepted) {
        Some(Ok((body, content_type))) => {
            Ok(([(CONTENT_TYPE, content_type)], body).into_response())
        }
        Some(Err(error)) => Err(corrupt(error)),
        None => Ok(Json(to_json()).into_response()),
    }
}

/// Like [`negotiate`], but for endpoints with no JSON DTO to fall back to (e.g. an ad hoc
/// composition preview) — defaults to returning `turtle` verbatim instead of a JSON body.
///
/// # Errors
///
/// Propagates whatever `corrupt` maps a [`shacl_validation::ShaclError`] to, if `turtle`
/// unexpectedly fails to reparse into the negotiated format.
pub fn negotiate_rdf_only<E>(
    headers: &HeaderMap,
    turtle: &str,
    corrupt: impl FnOnce(shacl_validation::ShaclError) -> E,
) -> Result<Response, E> {
    let accepted = accepted_rdf_media_types(headers);
    match shacl_validation::negotiate_rdf(turtle, &accepted) {
        Some(Ok((body, content_type))) => {
            Ok(([(CONTENT_TYPE, content_type)], body).into_response())
        }
        Some(Err(error)) => Err(corrupt(error)),
        None => Ok(([(CONTENT_TYPE, "text/turtle")], turtle.to_owned()).into_response()),
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::accepted_rdf_media_types;
    use axum::http::HeaderMap;
    use axum::http::header::ACCEPT;

    fn headers_with_accept(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, value.parse().expect("valid header value"));
        headers
    }

    #[test]
    fn excludes_bare_application_json() {
        let headers = headers_with_accept("application/json");
        assert!(accepted_rdf_media_types(&headers).is_empty());
    }

    #[test]
    fn excludes_application_json_with_parameters() {
        let headers = headers_with_accept("application/json; charset=utf-8");
        assert!(accepted_rdf_media_types(&headers).is_empty());
    }

    #[test]
    fn keeps_other_rdf_media_types_alongside_an_excluded_one() {
        let headers = headers_with_accept("application/json, text/turtle");
        assert_eq!(accepted_rdf_media_types(&headers), vec!["text/turtle"]);
    }

    #[test]
    fn keeps_json_ld_specific_media_type() {
        let headers = headers_with_accept("application/ld+json");
        assert_eq!(
            accepted_rdf_media_types(&headers),
            vec!["application/ld+json"]
        );
    }

    /// Regression test for the real bug this allowlist fixes: Chrome's default `Accept` header
    /// on a `fetch()`/XHR call with no explicit `Accept` set. Must fall back to the JSON
    /// summary, not silently negotiate N-Triples via `text/plain`'s legacy oxrdfio alias.
    #[test]
    fn excludes_a_browsers_default_accept_header() {
        let headers = headers_with_accept("application/json, text/plain, */*");
        assert!(accepted_rdf_media_types(&headers).is_empty());
    }

    #[test]
    fn excludes_bare_text_plain() {
        let headers = headers_with_accept("text/plain");
        assert!(accepted_rdf_media_types(&headers).is_empty());
    }
}
