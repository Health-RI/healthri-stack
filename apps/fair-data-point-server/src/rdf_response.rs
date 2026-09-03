//! Shared `Accept`-header content negotiation for endpoints that can return either a JSON
//! metadata DTO or the raw RDF document, mirroring the reference FAIR Data Point's split
//! between its JSON and RDF-serialization response mappings.

use axum::http::HeaderMap;
use axum::http::header::ACCEPT;

pub fn wants_turtle(headers: &HeaderMap) -> bool {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.contains("text/turtle"))
}
