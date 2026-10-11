//! What a search can filter on: the SHACL shapes the connected sources declare.
//!
//! The catalog knows no metadata vocabulary, so it can't list searchable fields itself. Each
//! source's published SHACL schemas say what they hold; this fetches them live over the sources'
//! public SPARQL endpoints (nothing is added to a FAIR Data Point for this) and merges them into
//! one list of fields (see [`crate::fields`]). The server owns that merge so the client only
//! renders it, and the structured search can check a filter against the very same fields.

use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::federation::{FederationContext, SourceOutcome, SourceReport, SourceStatus};
use crate::fields::{SearchField, SourceShapes, merge_fields, parse_property_shapes};
use crate::sources::FdpSource;

const MEDIA_TYPE_TURTLE: &str = "text/turtle";

/// Everything a filter UI needs from a source's schemas: every `sh:NodeShape` with its property
/// shapes, and the `rdf:List` cells of their `sh:in` value lists (a property shape's blank-node
/// structure is only meaningful when its list cells come along).
const SHAPES_QUERY: &str = "\
PREFIX sh: <http://www.w3.org/ns/shacl#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
CONSTRUCT {
  ?shape ?shapeP ?shapeO .
  ?prop ?propP ?propO .
  ?cell ?cellP ?cellO .
}
WHERE {
  ?shape a sh:NodeShape .
  { ?shape ?shapeP ?shapeO }
  UNION { ?shape sh:property ?prop . ?prop ?propP ?propO }
  UNION { ?shape sh:property/sh:in/rdf:rest* ?cell . ?cell ?cellP ?cellO }
}";

/// `GET /api/search/fields`'s response: the merged fields, plus how each source fared (a source
/// that didn't answer says nothing about what it holds, so its fields are simply missing).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SearchFieldsResponse {
    fields: Vec<SearchField>,
    sources: Vec<SourceReport>,
}

/// Builds the response from what each source answered with. A source that answered with
/// something that isn't Turtle is reported as failed; one with no shapes is answered but
/// contributes no fields.
fn build_response(outcomes: &[(FdpSource, SourceOutcome)]) -> SearchFieldsResponse {
    let mut declared = Vec::new();
    let mut sources = Vec::new();
    for (source, outcome) in outcomes {
        let mut status = outcome.status();
        if let SourceOutcome::Answered(body) = outcome {
            match parse_property_shapes(body) {
                Ok(shapes) => declared.push(SourceShapes {
                    source_id: source.id,
                    label: source.label.clone(),
                    shapes,
                }),
                Err(error) => {
                    tracing::warn!(source = %source.label, error = %error, "federated source returned unreadable schemas");
                    status = SourceStatus::Failed;
                }
            }
        }
        sources.push(SourceReport::new(source, status));
    }
    SourceReport::sort(&mut sources);
    SearchFieldsResponse {
        fields: merge_fields(&declared),
        sources,
    }
}

/// `GET /api/search/fields` - what can be filtered on across the active sources.
///
/// # Errors
///
/// Returns an error if the list of sources can't be read. A source that doesn't answer is
/// reported in the response, not an error.
#[utoipa::path(
    get,
    path = "/search/fields",
    operation_id = "search_fields",
    responses((status = axum::http::StatusCode::OK, body = SearchFieldsResponse))
)]
pub async fn search_fields(
    State(state): State<AppState>,
) -> Result<Json<SearchFieldsResponse>, AppError> {
    let sources = crate::sources::list_active(&state.db).await?;
    let mut cache_key: Vec<Uuid> = sources.iter().map(|source| source.id).collect();
    cache_key.sort_unstable();
    if let Some(cached) = state.fields_cache.get(&cache_key).await {
        return Ok(Json(cached));
    }

    let context =
        FederationContext::from_headers(&axum::http::HeaderMap::new(), state.federation_max_hops);
    let outcomes = state
        .federation
        .fan_out_per_source(
            MEDIA_TYPE_TURTLE,
            &sources,
            &state.public_base_url,
            &context,
            |_| Some(SHAPES_QUERY.to_owned()),
        )
        .await;

    let response = build_response(&outcomes);
    state.fields_cache.insert(cache_key, response.clone()).await;
    Ok(Json(response))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use chrono::Utc;

    use super::*;
    use crate::sources::SourceKind;

    fn source(label: &str) -> FdpSource {
        FdpSource {
            id: Uuid::new_v4(),
            label: label.to_owned(),
            kind: SourceKind::Fdp,
            base_url: format!("http://{label}.example"),
            sparql_endpoint_url: format!("http://{label}.example/sparql"),
            active: true,
            last_health_check_at: None,
            last_health_status: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    fn shapes_with(datatype: &str) -> SourceOutcome {
        SourceOutcome::Answered(
            format!(
                "@prefix sh: <http://www.w3.org/ns/shacl#> .
                 @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
                 <urn:shape> a sh:NodeShape ; sh:targetClass <urn:Thing> ;
                   sh:property [ sh:path <urn:title> ; sh:datatype xsd:{datatype} ] ."
            )
            .into_bytes(),
        )
    }

    fn statuses(response: &SearchFieldsResponse) -> Vec<SourceStatus> {
        response.sources.iter().map(SourceReport::status).collect()
    }

    #[test]
    fn sources_that_agree_give_one_field() {
        let response = build_response(&[
            (source("alpha"), shapes_with("string")),
            (source("beta"), shapes_with("string")),
        ]);

        assert_eq!(response.fields.len(), 1);
        assert_eq!(statuses(&response), [SourceStatus::Answered; 2]);
    }

    #[test]
    fn a_source_without_shapes_is_answered_but_adds_no_fields() {
        let response = build_response(&[(source("alpha"), SourceOutcome::Answered(Vec::new()))]);

        assert!(response.fields.is_empty());
        assert_eq!(statuses(&response), [SourceStatus::Answered]);
    }

    #[test]
    fn an_unreadable_answer_counts_as_failed() {
        let response = build_response(&[(
            source("alpha"),
            SourceOutcome::Answered(b"this is not turtle".to_vec()),
        )]);

        assert!(response.fields.is_empty());
        assert_eq!(statuses(&response), [SourceStatus::Failed]);
    }

    #[test]
    fn sources_that_did_not_answer_are_reported_in_label_order() {
        let response = build_response(&[
            (source("zeta"), shapes_with("string")),
            (source("down"), SourceOutcome::TimedOut),
            (source("alpha"), shapes_with("string")),
        ]);

        let labels: Vec<&str> = response.fields[0].origin_labels().collect();
        assert_eq!(labels, ["alpha", "zeta"]);
        assert_eq!(
            statuses(&response),
            [
                SourceStatus::Answered,
                SourceStatus::TimedOut,
                SourceStatus::Answered
            ]
        );
    }

    /// Runs `SHAPES_QUERY` for real, against a store holding a schema and an unrelated resource,
    /// and reads the answer the way the endpoint does.
    #[test]
    fn the_query_returns_shapes_with_their_value_lists_and_nothing_else() {
        let store = triple_store::TripleStore::open_in_memory().expect("store");
        store
            .load_turtle(
                "urn:schema",
                "@prefix sh: <http://www.w3.org/ns/shacl#> .
                 @prefix dct: <http://purl.org/dc/terms/> .
                 <urn:shape> a sh:NodeShape ; sh:targetClass <urn:Thing> ;
                   sh:property [ sh:path dct:title ; sh:name \"Title\" ;
                                 sh:in ( \"alpha\" \"beta\" ) ] .",
            )
            .expect("load schema");
        store
            .load_turtle(
                "urn:resource",
                "<urn:thing> <urn:unrelated> \"private value\" .",
            )
            .expect("load resource");

        let outcome = store
            .query(SHAPES_QUERY, &[MEDIA_TYPE_TURTLE])
            .expect("query");
        let response = build_response(&[(source("alpha"), SourceOutcome::Answered(outcome.body))]);

        assert_eq!(response.fields.len(), 1);
        let json = serde_json::to_string(&response).expect("serializes");
        assert!(
            json.contains("\"in\":[\"alpha\",\"beta\"]"),
            "the sh:in list: {json}"
        );
        assert!(json.contains("Title"));
        assert!(!json.contains("private value"), "no resource data: {json}");
    }
}
