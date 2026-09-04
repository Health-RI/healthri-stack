use axum::extract::{Query, State};
use axum::http::header::CONTENT_TYPE;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;

use crate::AppState;
use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct SparqlQueryParams {
    query: String,
}

/// Read-only SPARQL querying across every metadata schema and resource stored so far.
/// `SELECT`/`ASK` respond as SPARQL 1.1 Query Results JSON; `CONSTRUCT`/`DESCRIBE` respond as
/// Turtle. SPARQL Update is never accepted — see [`triple_store::TripleStore::query`].
pub async fn query(
    State(state): State<AppState>,
    Query(params): Query<SparqlQueryParams>,
) -> Result<Response, AppError> {
    let outcome = state
        .triple_store
        .query(&params.query)
        .map_err(AppError::TripleStore)?;

    Ok(([(CONTENT_TYPE, outcome.content_type)], outcome.body).into_response())
}
