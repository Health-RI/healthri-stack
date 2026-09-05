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

/// Splits the `Accept` header into an ordered list of media types, most preferred first. This
/// is a simple first-listed-first-matched preference order, not full RFC 9110 quality-value
/// negotiation — good enough for the common case of a client sending one explicit type or `*/*`.
fn accepted_media_types(headers: &HeaderMap) -> Vec<&str> {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(',').map(str::trim).collect())
        .unwrap_or_default()
}
