//! What a search can filter on: the SHACL shapes the connected sources declare.
//!
//! The catalog knows no metadata vocabulary, so it can't list searchable fields itself. Each
//! Metadata Point's published SHACL schemas say what it holds; this fetches them live over its
//! public SPARQL endpoint (nothing is added to the Metadata Point for this), and, alongside, which properties
//! its resources really have values for, since a schema declares far more than gets filled in. A nested catalog is asked for
//! its own merged fields instead, which carry who declares each one, so the merge here sees the
//! Metadata Points behind it as if they were connected directly. The merge itself is in [`crate::fields`]:
//! the server owns it so the client only renders it, and a structured search can be checked
//! against the very same fields.

use std::collections::{BTreeMap, BTreeSet};

use axum::Json;
use axum::extract::State;
use axum::http::HeaderMap;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::compile::used_predicates_query;
use crate::error::AppError;
use crate::federation::{
    CatalogOperation, FederationContext, OutboundRequest, SourceOutcome, SourceReport, SourceStatus,
};
use crate::fields::{SearchField, SourceShapes, merge_fields, parse_property_shapes};
use crate::sources::{MetadataPointSource, SourceKind};
use crate::sparql_results::read_column;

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

/// What can be filtered on, merged across the sources, plus how each source fared (a source that
/// didn't answer says nothing about what it holds, so its fields are simply missing).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SearchFieldsResponse {
    fields: Vec<SearchField>,
    sources: Vec<SourceReport>,
}

impl SearchFieldsResponse {
    #[must_use]
    pub fn fields(&self) -> &[SearchField] {
        &self.fields
    }
}

/// What one source's answer adds: the shapes it declares, and for a nested catalog the fields its
/// sources use and how they fared.
struct Declared {
    shapes: Vec<SourceShapes>,
    used: BTreeSet<String>,
    children: Vec<SourceReport>,
}

/// Reads one source's answer, or `None` when it isn't usable.
fn read_answer(source: &MetadataPointSource, body: &[u8]) -> Option<Declared> {
    match source.kind {
        SourceKind::MetadataPoint => {
            let shapes = parse_property_shapes(body).ok()?;
            Some(Declared {
                shapes: vec![SourceShapes {
                    source_id: source.id,
                    label: source.label.clone(),
                    base_url: source.base_url.clone(),
                    shapes,
                }],
                used: BTreeSet::new(),
                children: Vec::new(),
            })
        }
        SourceKind::FederatedCatalog => {
            let response: SearchFieldsResponse = serde_json::from_slice(body).ok()?;
            Some(Declared {
                shapes: shapes_by_origin(&response.fields),
                used: response
                    .fields
                    .iter()
                    .filter(|field| field.in_use())
                    .map(|field| field.path().to_owned())
                    .collect(),
                children: response.sources,
            })
        }
    }
}

/// Turns a nested catalog's merged fields back into each underlying source's shapes, so merging
/// them with this node's own sources sees every declaration, conflicts included.
fn shapes_by_origin(fields: &[SearchField]) -> Vec<SourceShapes> {
    let mut by_source: BTreeMap<String, SourceShapes> = BTreeMap::new();
    for origin in fields.iter().flat_map(SearchField::origins) {
        by_source
            .entry(origin.base_url().to_owned())
            .or_insert_with(|| SourceShapes {
                source_id: origin.source_id(),
                label: origin.label().to_owned(),
                base_url: origin.base_url().to_owned(),
                shapes: Vec::new(),
            })
            .shapes
            .push(origin.shape().clone());
    }
    by_source.into_values().collect()
}

/// Builds the response from what each source answered with: `outcomes` to the request for its
/// fields, `usage` to the one for the properties a Metadata Point's resources use. A source whose
/// answer about its fields isn't usable is reported as failed; one with no shapes is answered but
/// contributes no fields. An unusable answer about usage only leaves that source's fields unused.
fn build_response(
    outcomes: &[(MetadataPointSource, SourceOutcome)],
    usage: &[(MetadataPointSource, SourceOutcome)],
) -> SearchFieldsResponse {
    let mut used: BTreeSet<String> = usage
        .iter()
        .filter_map(|(_, outcome)| match outcome {
            SourceOutcome::Answered(body) => read_column(body, "predicate"),
            _ => None,
        })
        .flatten()
        .collect();
    let mut declared = Vec::new();
    let mut sources = Vec::new();
    for (source, outcome) in outcomes {
        let mut status = outcome.status();
        let mut report = SourceReport::new(source, status);
        if let SourceOutcome::Answered(body) = outcome {
            if let Some(answer) = read_answer(source, body) {
                declared.extend(answer.shapes);
                used.extend(answer.used);
                report = report.with_children(answer.children);
            } else {
                tracing::warn!(source = %source.label, "federated source returned unreadable schemas");
                status = SourceStatus::Failed;
                report = SourceReport::new(source, status);
            }
        }
        sources.push(report);
    }
    SourceReport::sort(&mut sources);
    SearchFieldsResponse {
        fields: merge_fields(&declared, &used),
        sources,
    }
}

/// What to ask a source for its fields: a query for its shapes if it is a Metadata Point, a
/// request for its merged fields if it is a catalog.
fn request_for(source: &MetadataPointSource) -> OutboundRequest {
    match source.kind {
        SourceKind::MetadataPoint => OutboundRequest::sparql_for_turtle(SHAPES_QUERY.to_owned()),
        SourceKind::FederatedCatalog => {
            OutboundRequest::catalog(CatalogOperation::Fields, String::new())
        }
    }
}

/// The fields across the active sources, fetched live. A fresh request is cached per set of
/// active sources; one forwarded by another catalog is not.
///
/// # Errors
///
/// Returns an error if the list of sources can't be read. A source that doesn't answer is
/// reported in the response, not an error.
pub async fn collect_fields(
    state: &AppState,
    context: &FederationContext,
) -> Result<SearchFieldsResponse, AppError> {
    let sources = crate::sources::list_active(&state.db).await?;
    let mut cache_key: Vec<Uuid> = sources.iter().map(|source| source.id).collect();
    cache_key.sort_unstable();
    let cacheable = context.is_top_of_chain();
    if cacheable && let Some(cached) = state.fields_cache.get(&cache_key).await {
        return Ok(cached);
    }

    // A nested catalog says which of its fields are in use in its own answer.
    let metadata_points: Vec<MetadataPointSource> = sources
        .iter()
        .filter(|source| source.kind == SourceKind::MetadataPoint)
        .cloned()
        .collect();
    let used_query = used_predicates_query();
    let (outcomes, usage) = tokio::join!(
        state
            .federation
            .fan_out_per_source(&sources, &state.public_base_url, context, |source| {
                Some(request_for(source))
            }),
        state.federation.fan_out_per_source(
            &metadata_points,
            &state.public_base_url,
            context,
            |_| { Some(OutboundRequest::sparql(used_query.clone())) }
        ),
    );
    let response = build_response(&outcomes, &usage);

    if cacheable {
        state.fields_cache.insert(cache_key, response.clone()).await;
    }
    Ok(response)
}

/// `GET /api/search/fields` - what can be filtered on across the active sources.
///
/// # Errors
///
/// See [`collect_fields`].
#[utoipa::path(
    get,
    path = "/search/fields",
    operation_id = "search_fields",
    responses((status = axum::http::StatusCode::OK, body = SearchFieldsResponse))
)]
pub async fn search_fields(
    State(state): State<AppState>,
) -> Result<Json<SearchFieldsResponse>, AppError> {
    let context = FederationContext::from_headers(&HeaderMap::new(), state.federation_max_hops);
    Ok(Json(collect_fields(&state, &context).await?))
}

/// `POST /api/federation/fields` - the same, for another catalog that has this one as a source.
///
/// Public like a Metadata Point's SPARQL endpoint, since that catalog has no user token to send;
/// the hop budget and path on the request keep catalogs registered with each other from looping.
///
/// # Errors
///
/// See [`collect_fields`].
pub async fn federation_fields(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<SearchFieldsResponse>, AppError> {
    let context = FederationContext::from_headers(&headers, state.federation_max_hops);
    Ok(Json(collect_fields(&state, &context).await?))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use chrono::Utc;

    use super::*;
    use crate::federation::MEDIA_TYPE_TURTLE;
    use crate::sources::SourceKind;

    fn source(label: &str) -> MetadataPointSource {
        MetadataPointSource {
            id: Uuid::new_v4(),
            label: label.to_owned(),
            kind: SourceKind::MetadataPoint,
            base_url: format!("http://{label}.example"),
            endpoint_url: format!("http://{label}.example/sparql"),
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
        let response = build_response(
            &[
                (source("alpha"), shapes_with("string")),
                (source("beta"), shapes_with("string")),
            ],
            &[],
        );

        assert_eq!(response.fields.len(), 1);
        assert_eq!(statuses(&response), [SourceStatus::Answered; 2]);
    }

    #[test]
    fn a_source_without_shapes_is_answered_but_adds_no_fields() {
        let response = build_response(
            &[(source("alpha"), SourceOutcome::Answered(Vec::new()))],
            &[],
        );

        assert!(response.fields.is_empty());
        assert_eq!(statuses(&response), [SourceStatus::Answered]);
    }

    #[test]
    fn an_unreadable_answer_counts_as_failed() {
        let response = build_response(
            &[(
                source("alpha"),
                SourceOutcome::Answered(b"this is not turtle".to_vec()),
            )],
            &[],
        );

        assert!(response.fields.is_empty());
        assert_eq!(statuses(&response), [SourceStatus::Failed]);
    }

    #[test]
    fn sources_that_did_not_answer_are_reported_in_label_order() {
        let response = build_response(
            &[
                (source("zeta"), shapes_with("string")),
                (source("down"), SourceOutcome::TimedOut),
                (source("alpha"), shapes_with("string")),
            ],
            &[],
        );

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
            .query(
                SHAPES_QUERY,
                &[MEDIA_TYPE_TURTLE],
                triple_store::QueryLimits {
                    timeout: std::time::Duration::from_secs(30),
                    max_results: 100_000,
                },
            )
            .expect("query");
        let response = build_response(
            &[(source("alpha"), SourceOutcome::Answered(outcome.body))],
            &[],
        );

        assert_eq!(response.fields.len(), 1);
        let json = serde_json::to_string(&response).expect("serializes");
        assert!(
            json.contains("\"in\":[\"alpha\",\"beta\"]"),
            "the sh:in list: {json}"
        );
        assert!(json.contains("Title"));
        assert!(!json.contains("private value"), "no resource data: {json}");
    }

    fn used(predicates: &[&str]) -> SourceOutcome {
        let bindings: Vec<String> = predicates
            .iter()
            .map(|predicate| format!(r#"{{"predicate":{{"type":"uri","value":"{predicate}"}}}}"#))
            .collect();
        SourceOutcome::Answered(
            format!(
                r#"{{"head":{{"vars":["predicate"]}},"results":{{"bindings":[{}]}}}}"#,
                bindings.join(",")
            )
            .into_bytes(),
        )
    }

    #[test]
    fn a_field_is_in_use_when_some_metadata_point_or_nested_catalog_says_so() {
        let alpha = source("alpha");
        let mut nested = source("nested");
        nested.kind = SourceKind::FederatedCatalog;
        let nested_fields = build_response(
            &[(source("gamma"), shapes_with("string"))],
            &[(source("gamma"), used(&["urn:title"]))],
        );
        assert!(nested_fields.fields[0].in_use());

        let unused = build_response(
            &[(alpha.clone(), shapes_with("string"))],
            &[(alpha.clone(), used(&["urn:other"]))],
        );
        assert!(!unused.fields[0].in_use());

        let through_nested = build_response(
            &[
                (alpha.clone(), shapes_with("string")),
                (
                    nested,
                    SourceOutcome::Answered(serde_json::to_vec(&nested_fields).expect("json")),
                ),
            ],
            &[(alpha, SourceOutcome::TimedOut)],
        );
        assert!(through_nested.fields[0].in_use());
        assert_eq!(
            statuses(&through_nested),
            [SourceStatus::Answered; 2],
            "a source that doesn't say what it uses still answered about its fields"
        );
    }
}
