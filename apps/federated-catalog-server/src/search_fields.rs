//! What a search can filter on: the SHACL shapes the connected sources declare.
//!
//! The catalog knows no metadata vocabulary, so it can't list searchable fields itself. Each
//! source's published SHACL schemas say what they hold; this fetches them live over the sources'
//! public SPARQL endpoints (nothing is added to a FAIR Data Point for this) and hands them to the
//! client as they are, one document per source. Parsing them into fields and merging the
//! fields of several sources - including what to do when they disagree about a property - is the
//! client's job, in `@health-ri/shacl-form` and `@health-ri/search-builder`.

use axum::Json;
use axum::extract::State;
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::federation::{FederationContext, SourceOutcome, SourceReport, SourceStatus};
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

/// One source's SHACL schemas, as a single Turtle document.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SourceSchemas {
    source_id: Uuid,
    label: String,
    shacl_document: String,
    /// The classes the shapes target, so the client can pick out the shapes to read.
    target_classes: Vec<String>,
}

/// `GET /api/search/schemas`'s response: the schemas of every source that has some, plus how each
/// source fared (a source that didn't answer says nothing about what it holds).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SearchSchemasResponse {
    schemas: Vec<SourceSchemas>,
    sources: Vec<SourceReport>,
}

/// Builds the response from what each source answered with. A source that answered with
/// something that isn't Turtle is reported as failed; one with no shapes is answered but absent
/// from `schemas`.
fn build_response(outcomes: &[(FdpSource, SourceOutcome)]) -> SearchSchemasResponse {
    let mut schemas = Vec::new();
    let mut statuses = Vec::new();
    for (source, outcome) in outcomes {
        let mut status = outcome.status();
        if let SourceOutcome::Answered(body) = outcome {
            match parse_schemas(source, body) {
                Ok(Some(source_schemas)) => schemas.push(source_schemas),
                Ok(None) => {}
                Err(()) => status = SourceStatus::Failed,
            }
        }
        statuses.push((source, status));
    }
    schemas.sort_by(|a, b| a.label.cmp(&b.label).then(a.source_id.cmp(&b.source_id)));

    let mut sources: Vec<SourceReport> = statuses
        .into_iter()
        .map(|(source, status)| SourceReport::new(source, status))
        .collect();
    SourceReport::sort(&mut sources);
    SearchSchemasResponse { schemas, sources }
}

/// `Ok(None)` when the source holds no shapes, `Err` when its answer isn't usable Turtle.
fn parse_schemas(source: &FdpSource, body: &[u8]) -> Result<Option<SourceSchemas>, ()> {
    let shacl_document = std::str::from_utf8(body).map_err(|_| ())?;
    let target_classes = shacl_validation::target_classes(shacl_document).map_err(|error| {
        tracing::warn!(source = %source.label, error = %error, "federated source returned unreadable schemas");
    })?;
    if target_classes.is_empty() {
        return Ok(None);
    }
    Ok(Some(SourceSchemas {
        source_id: source.id,
        label: source.label.clone(),
        shacl_document: shacl_document.to_owned(),
        target_classes,
    }))
}

/// `GET /api/search/schemas` - the SHACL schemas of every active source.
///
/// # Errors
///
/// Returns an error if the list of sources can't be read. A source that doesn't answer is
/// reported in the response, not an error.
#[utoipa::path(
    get,
    path = "/search/schemas",
    operation_id = "search_schemas",
    responses((status = axum::http::StatusCode::OK, body = SearchSchemasResponse))
)]
pub async fn search_schemas(
    State(state): State<AppState>,
) -> Result<Json<SearchSchemasResponse>, AppError> {
    let sources = crate::sources::list_active(&state.db).await?;
    let mut cache_key: Vec<Uuid> = sources.iter().map(|source| source.id).collect();
    cache_key.sort_unstable();
    if let Some(cached) = state.schemas_cache.get(&cache_key).await {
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
    state
        .schemas_cache
        .insert(cache_key, response.clone())
        .await;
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

    const SHAPE: &str = "@prefix sh: <http://www.w3.org/ns/shacl#> .
        <urn:shape> a sh:NodeShape ; sh:targetClass <urn:Thing> .";

    fn answered(body: &str) -> SourceOutcome {
        SourceOutcome::Answered(body.as_bytes().to_vec())
    }

    #[test]
    fn a_source_with_shapes_contributes_its_document_and_target_classes() {
        let alpha = source("alpha");

        let response = build_response(&[(alpha.clone(), answered(SHAPE))]);

        assert_eq!(response.schemas.len(), 1);
        assert_eq!(response.schemas[0].source_id, alpha.id);
        assert_eq!(response.schemas[0].target_classes, ["urn:Thing"]);
        assert!(response.schemas[0].shacl_document.contains("urn:shape"));
        assert_eq!(response.sources[0].status(), SourceStatus::Answered);
    }

    #[test]
    fn a_source_without_shapes_is_answered_but_has_no_schemas() {
        let response = build_response(&[(source("alpha"), answered(""))]);

        assert!(response.schemas.is_empty());
        assert_eq!(response.sources[0].status(), SourceStatus::Answered);
    }

    #[test]
    fn an_unreadable_answer_counts_as_failed() {
        let response = build_response(&[(source("alpha"), answered("this is not turtle"))]);

        assert!(response.schemas.is_empty());
        assert_eq!(response.sources[0].status(), SourceStatus::Failed);
    }

    #[test]
    fn sources_that_did_not_answer_are_reported_and_the_rest_are_ordered_by_label() {
        let response = build_response(&[
            (source("zeta"), answered(SHAPE)),
            (source("down"), SourceOutcome::TimedOut),
            (source("alpha"), answered(SHAPE)),
        ]);

        let labels: Vec<&str> = response
            .schemas
            .iter()
            .map(|schemas| schemas.label.as_str())
            .collect();
        assert_eq!(labels, ["alpha", "zeta"]);
        let statuses: Vec<SourceStatus> =
            response.sources.iter().map(SourceReport::status).collect();
        assert_eq!(
            statuses,
            [
                SourceStatus::Answered,
                SourceStatus::TimedOut,
                SourceStatus::Answered
            ]
        );
    }

    /// Runs `SHAPES_QUERY` for real, against a store holding a schema and an unrelated resource.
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
        let turtle = String::from_utf8(outcome.body).expect("utf8");

        assert!(turtle.contains("Title"), "the property shape: {turtle}");
        assert!(
            turtle.contains("alpha") && turtle.contains("beta"),
            "the sh:in list: {turtle}"
        );
        assert!(
            !turtle.contains("private value"),
            "no resource data: {turtle}"
        );
        let parsed = shacl_validation::target_classes(&turtle).expect("valid turtle");
        assert_eq!(parsed, ["urn:Thing"]);
    }
}
