//! `GET`/`POST /api/search/sparql`, matching the reference FAIR Data Point's `/search/sparql`
//! path and its three [SPARQL 1.1 Protocol](https://www.w3.org/TR/sparql11-protocol/) request
//! shapes: a `query` URL parameter, an `application/x-www-form-urlencoded` body, or a raw
//! `application/sparql-query` body.

use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;

use crate::AppState;
use crate::error::AppError;

const MEDIA_TYPE_SPARQL_QUERY: &str = "application/sparql-query";
const MEDIA_TYPE_FORM_URLENCODED: &str = "application/x-www-form-urlencoded";

#[derive(Debug, Deserialize)]
pub struct SparqlQueryParams {
    query: String,
}

/// Handles `GET /api/search/sparql?query=...`.
pub async fn query_get(
    State(state): State<AppState>,
    Query(params): Query<SparqlQueryParams>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    run_query(&state, &params.query, &headers)
}

/// Handles `POST /api/search/sparql`, dispatching on `Content-Type` since the SPARQL 1.1
/// Protocol accepts either form-encoded or raw-query bodies on the same path.
pub async fn query_post(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, AppError> {
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let content_type = content_type.split(';').next().unwrap_or("").trim();

    let query = if content_type.eq_ignore_ascii_case(MEDIA_TYPE_SPARQL_QUERY) {
        String::from_utf8(body.to_vec())
            .map_err(|error| AppError::InvalidSparqlRequest(error.to_string()))?
    } else if content_type.eq_ignore_ascii_case(MEDIA_TYPE_FORM_URLENCODED) {
        let params: SparqlQueryParams = serde_urlencoded::from_bytes(&body)
            .map_err(|error| AppError::InvalidSparqlRequest(error.to_string()))?;
        params.query
    } else {
        return Err(AppError::UnsupportedSparqlContentType(
            content_type.to_owned(),
        ));
    };

    run_query(&state, &query, &headers)
}

fn run_query(state: &AppState, query: &str, headers: &HeaderMap) -> Result<Response, AppError> {
    let accepted = accepted_media_types(headers);
    let outcome = state
        .triple_store
        .query(query, &accepted)
        .map_err(AppError::TripleStore)?;

    Ok(([(CONTENT_TYPE, outcome.content_type)], outcome.body).into_response())
}

/// SPARQL 1.1 tabular results formats — the other half of this endpoint's negotiable media
/// types, alongside the RDF graph formats `dcat::rdf_response::RDF_MEDIA_TYPES` already lists
/// (a query can return either shape, depending on whether it's SELECT/ASK or
/// CONSTRUCT/DESCRIBE, so both need to be recognized here).
const SPARQL_RESULTS_MEDIA_TYPES: &[&str] = &[
    "application/sparql-results+json",
    "application/sparql-results+xml",
    "text/csv",
    "text/tab-separated-values",
];

/// Splits the `Accept` header into an ordered list of media types, most preferred first,
/// keeping only entries this endpoint actually negotiates (see [`SPARQL_RESULTS_MEDIA_TYPES`]
/// and `dcat::rdf_response::RDF_MEDIA_TYPES`) — matched as an *allowlist*, not "pass everything
/// through". An earlier version of this function did exactly that, which broke on a real
/// browser: a plain `fetch()`/XHR call with no explicit `Accept` header gets Chrome's default
/// `Accept: application/json, text/plain, */*`, and `sparesults::QueryResultsFormat::from_media_type`
/// treats bare `text/plain` as a legacy alias for CSV — so that default header silently
/// negotiated CSV instead of the JSON a client expecting `application/sparql-results+json`
/// would get. Same failure mode `dcat::rdf_response::accepted_rdf_media_types` had (see its own
/// doc comment) — found there via a live Playwright browser session, fixed here proactively
/// before `fair-data-point-client`'s SPARQL search UI could hit it too. This is a simple
/// first-listed-first-matched preference order, not full RFC 9110 quality-value negotiation.
fn accepted_media_types(headers: &HeaderMap) -> Vec<&str> {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .map(|value| {
            value
                .split(',')
                .map(str::trim)
                .filter(|media_type| {
                    let base = media_type.split(';').next().unwrap_or("").trim();
                    SPARQL_RESULTS_MEDIA_TYPES
                        .iter()
                        .chain(dcat::rdf_response::RDF_MEDIA_TYPES)
                        .any(|candidate| base.eq_ignore_ascii_case(candidate))
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::accepted_media_types;
    use axum::http::HeaderMap;
    use axum::http::header::ACCEPT;

    fn headers_with_accept(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, value.parse().expect("valid header value"));
        headers
    }

    #[test]
    fn excludes_a_browsers_default_accept_header() {
        let headers = headers_with_accept("application/json, text/plain, */*");
        assert!(accepted_media_types(&headers).is_empty());
    }

    #[test]
    fn keeps_an_explicit_sparql_results_json_request() {
        let headers = headers_with_accept("application/sparql-results+json");
        assert_eq!(
            accepted_media_types(&headers),
            vec!["application/sparql-results+json"]
        );
    }

    #[test]
    fn keeps_an_rdf_graph_format_request_for_construct_describe_queries() {
        let headers = headers_with_accept("text/turtle");
        assert_eq!(accepted_media_types(&headers), vec!["text/turtle"]);
    }
}
