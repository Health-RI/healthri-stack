//! `GET`/`POST /api/search/sparql`, matching the reference FAIR Data Point's `/search/sparql`
//! path and its three [SPARQL 1.1 Protocol](https://www.w3.org/TR/sparql11-protocol/) request
//! shapes: a `query` URL parameter, an `application/x-www-form-urlencoded` body, or a raw
//! `application/sparql-query` body.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::http::header::CONTENT_TYPE;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::AppState;
use crate::error::{ApiErrorBody, AppError};

const MEDIA_TYPE_SPARQL_QUERY: &str = "application/sparql-query";
const MEDIA_TYPE_FORM_URLENCODED: &str = "application/x-www-form-urlencoded";

/// The query of a SPARQL request: a URL parameter, or a field of a form-encoded body.
#[derive(Debug, Deserialize, utoipa::IntoParams, ToSchema)]
#[into_params(parameter_in = Query)]
pub struct SparqlQueryParams {
    /// A SPARQL 1.1 `SELECT`, `ASK`, `CONSTRUCT` or `DESCRIBE` query.
    query: String,
}

/// Answers a SPARQL query over every published resource and every released schema, in the format
/// the `Accept` header asks for. No sign-in is needed: this is what the FAIR Data Point publishes,
/// and a federated catalog queries it with no token to forward.
///
/// A query may run for a limited time and give a limited number of rows, both set by the server;
/// one that goes over is stopped (`503`) or refused (`400`). Page a large answer with `LIMIT` and
/// `OFFSET`, ordered by something stable. SPARQL Update is not accepted, and neither is a
/// federated query (`SERVICE`): this server never sends a request elsewhere on a caller's behalf.
/// Every query runs over all published graphs together, so `FROM` and `FROM NAMED` are refused
/// rather than ignored.
#[utoipa::path(
    get,
    path = "/search/sparql",
    operation_id = "sparql_query_get",
    params(SparqlQueryParams),
    security(()),
    responses(
        (status = 200, description = "The answer: results for SELECT and ASK, RDF for CONSTRUCT and DESCRIBE",
            content(
                (String = "application/sparql-results+json"),
                (String = "application/sparql-results+xml"),
                (String = "text/csv"),
                (String = "text/tab-separated-values"),
                (String = "text/turtle"),
                (String = "application/rdf+xml"),
                (String = "application/ld+json"),
                (String = "application/n-triples"),
            )),
        (status = 400, description = "The query cannot be read, uses SERVICE, FROM or FROM NAMED, or its answer has too many results", body = ApiErrorBody),
        (status = 406, description = "The answer cannot be written in any requested media type", body = ApiErrorBody),
        (status = 503, description = "The query ran past its time limit and was stopped", body = ApiErrorBody),
    )
)]
pub async fn query_get(
    State(state): State<AppState>,
    Query(params): Query<SparqlQueryParams>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    run_query(&state, params.query, &headers).await
}

/// The same as the `GET`, with the query in the body: raw (`application/sparql-query`) or as a
/// `query` field of a form (`application/x-www-form-urlencoded`), as the SPARQL 1.1 Protocol has
/// it. For a query too long for a URL.
#[utoipa::path(
    post,
    path = "/search/sparql",
    operation_id = "sparql_query_post",
    request_body(content(
        (String = "application/sparql-query"),
        (SparqlQueryParams = "application/x-www-form-urlencoded"),
    )),
    security(()),
    responses(
        (status = 200, description = "The answer: results for SELECT and ASK, RDF for CONSTRUCT and DESCRIBE",
            content(
                (String = "application/sparql-results+json"),
                (String = "application/sparql-results+xml"),
                (String = "text/csv"),
                (String = "text/tab-separated-values"),
                (String = "text/turtle"),
                (String = "application/rdf+xml"),
                (String = "application/ld+json"),
                (String = "application/n-triples"),
            )),
        (status = 400, description = "The query cannot be read, uses SERVICE, FROM or FROM NAMED, or its answer has too many results", body = ApiErrorBody),
        (status = 406, description = "The answer cannot be written in any requested media type", body = ApiErrorBody),
        (status = 415, description = "The body is neither a raw query nor a form", body = ApiErrorBody),
        (status = 503, description = "The query ran past its time limit and was stopped", body = ApiErrorBody),
    )
)]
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

    run_query(&state, query, &headers).await
}

/// Runs the query on a thread of its own: evaluating one is CPU work that can take as long as its
/// time limit, and must not hold up the threads that answer everyone else. The query is bounded by
/// the server's [`triple_store::QueryLimits`].
async fn run_query(
    state: &AppState,
    query: String,
    headers: &HeaderMap,
) -> Result<Response, AppError> {
    let accepted = accepted_media_types(headers)?;
    let triple_store = Arc::clone(&state.triple_store);
    let limits = state.sparql_limits;
    let outcome =
        tokio::task::spawn_blocking(move || triple_store.query(&query, &accepted, limits))
            .await
            .map_err(|error| {
                AppError::TripleStore(triple_store::TripleStoreError::QueryFailed(format!(
                    "the query task did not finish: {error}"
                )))
            })?
            .map_err(AppError::TripleStore)?;

    Ok(([(CONTENT_TYPE, outcome.content_type)], outcome.body).into_response())
}

/// SPARQL 1.1 tabular results formats — the other half of this endpoint's negotiable media
/// types, alongside the RDF graph formats `rdf_negotiation::RDF_MEDIA_TYPES` already lists
/// (a query can return either shape, depending on whether it's SELECT/ASK or
/// CONSTRUCT/DESCRIBE, so both need to be recognized here).
const SPARQL_RESULTS_MEDIA_TYPES: &[&str] = &[
    "application/sparql-results+json",
    "application/sparql-results+xml",
    "text/csv",
    "text/tab-separated-values",
];

/// The media types this endpoint answers in, read from the `Accept` header, most preferred first
/// (`*/*` stays as it is, and means the query's own default); empty when the caller has no
/// preference.
///
/// Matched as an *allowlist* of the formats this endpoint negotiates (see
/// [`SPARQL_RESULTS_MEDIA_TYPES`] and `rdf_negotiation::RDF_MEDIA_TYPES`), never "pass everything
/// through". An earlier version did exactly that, which broke on a real browser: a plain
/// `fetch()`/XHR call with no explicit `Accept` header gets Chrome's default `Accept:
/// application/json, text/plain, */*`, and `sparesults::QueryResultsFormat::from_media_type` treats
/// bare `text/plain` as a legacy alias for CSV, so that default header silently negotiated CSV
/// instead of the JSON a client expecting `application/sparql-results+json` would get. Same
/// failure mode `rdf_negotiation` had, found there through a live Playwright browser session.
///
/// `application/json` asks for the SPARQL results in JSON; a range like `text/*` asks for any
/// format of that kind.
///
/// # Errors
///
/// Returns [`triple_store::TripleStoreError::NotAcceptable`] when the header lists media types and
/// none of them is a format this endpoint can answer in.
fn accepted_media_types(headers: &HeaderMap) -> Result<Vec<&'static str>, AppError> {
    const JSON_RESULTS: &str = "application/sparql-results+json";
    let Some(ranges) = rdf_negotiation::accepted_ranges(headers) else {
        return Ok(Vec::new());
    };
    let offered: Vec<&'static str> = SPARQL_RESULTS_MEDIA_TYPES
        .iter()
        .chain(rdf_negotiation::RDF_MEDIA_TYPES)
        .copied()
        .collect();
    let mut accepted: Vec<&'static str> = Vec::new();
    for range in &ranges {
        if range == rdf_negotiation::ANY {
            accepted.push(rdf_negotiation::ANY);
        } else if range == "application/json" {
            accepted.push(JSON_RESULTS);
        } else {
            accepted.extend(
                offered
                    .iter()
                    .filter(|media_type| rdf_negotiation::range_matches(range, media_type)),
            );
        }
    }
    if accepted.is_empty() {
        return Err(AppError::TripleStore(
            triple_store::TripleStoreError::NotAcceptable,
        ));
    }
    Ok(accepted)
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

    fn accepted(value: &str) -> Option<Vec<&'static str>> {
        accepted_media_types(&headers_with_accept(value)).ok()
    }

    #[test]
    fn no_header_is_no_preference() {
        assert_eq!(
            accepted_media_types(&HeaderMap::new()).expect("fine"),
            Vec::<&str>::new()
        );
    }

    /// A browser's default must not negotiate CSV through `text/plain`'s alias: the JSON it asks
    /// for first is what it gets, with the wildcard as the fallback.
    #[test]
    fn a_browsers_default_accept_header_gets_json_not_csv() {
        assert_eq!(
            accepted("application/json, text/plain, */*"),
            Some(vec!["application/sparql-results+json", "*/*"])
        );
    }

    #[test]
    fn keeps_an_explicit_sparql_results_json_request() {
        assert_eq!(
            accepted("application/sparql-results+json"),
            Some(vec!["application/sparql-results+json"])
        );
    }

    #[test]
    fn keeps_the_order_of_several_requested_formats() {
        assert_eq!(
            accepted("text/csv, application/sparql-results+xml;q=0.5, text/turtle"),
            Some(vec![
                "text/csv",
                "text/turtle",
                "application/sparql-results+xml"
            ])
        );
    }

    #[test]
    fn a_family_wildcard_offers_every_format_of_that_kind() {
        let text = accepted("text/*").expect("some text format");
        assert!(text.contains(&"text/csv") && text.contains(&"text/turtle"));
        assert!(!text.contains(&"application/sparql-results+json"));
    }

    #[test]
    fn what_this_endpoint_cannot_write_is_not_acceptable() {
        assert_eq!(accepted("text/plain"), None);
        assert_eq!(accepted("text/html"), None);
        assert_eq!(accepted("application/xml, image/png"), None);
    }
}
