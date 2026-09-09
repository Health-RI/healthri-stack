//! Shared `Accept`-header content negotiation for endpoints that can return either a JSON
//! metadata DTO or an RDF serialization of a stored document.
//!
//! Mirrors the reference FAIR Data Point's split between its JSON and RDF-serialization response
//! mappings. Generic over the caller's own error type so both `fair-data-point-server` and
//! `catalog-server` can share this without either depending on the other's `AppError`.

use axum::Json;
use axum::http::HeaderMap;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

/// Splits the `Accept` header into an ordered list of media types, most preferred first,
/// excluding a bare `application/json` — that's this server's own JSON summary DTO convention,
/// never a request for an RDF serialization, even though oxigraph's own format recognition would
/// otherwise treat it as one (unconventional) media type for JSON-LD. This is a simple
/// first-listed-first-matched preference order, not full RFC 9110 quality-value negotiation.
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
                    !base.eq_ignore_ascii_case("application/json")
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
}
