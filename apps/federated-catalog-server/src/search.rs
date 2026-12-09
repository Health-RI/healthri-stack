//! The structured search: free text and facets in, resources found across the connected sources
//! out.
//!
//! The request is checked against the fields the sources declare and compiled to SPARQL (see
//! [`crate::compile`]), sent to every active Metadata Point; a nested catalog is sent the same
//! structured search instead, and runs it against its own sources. The answers are merged by
//! resource IRI, so a resource reached along two paths is one result that says where it was found.
//! The response also says how every source fared, nested ones included, so a source that didn't
//! answer is never mistaken for one with nothing to find.

use std::collections::{BTreeMap, BTreeSet};

use axum::Json;
use axum::extract::State;
use axum::http::HeaderMap;
use oxigraph::model::Term;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::AppState;
use crate::compile::{CompiledSearch, FacetFilter, column_variable, compile};
use crate::error::AppError;
use crate::federation::{
    CatalogOperation, FederationContext, OutboundRequest, SourceOutcome, SourceReport, SourceStatus,
};
use crate::search_fields::collect_fields;
use crate::sources::{MetadataPointSource, SourceKind};
use crate::sparql_results::{solutions, term_text};

/// A search: free text, facets, and how many resources each source may contribute.
///
/// Some value of a resource must contain the text, and the resource must match every facet. The
/// limit can't exceed what this node allows. Every part is optional; an empty search lists
/// resources.
#[derive(Debug, Clone, Default, Deserialize, Serialize, ToSchema)]
pub struct SearchRequest {
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub facets: Vec<FacetFilter>,
    #[serde(default)]
    pub limit: Option<u32>,
}

/// Where a resource was found: a Metadata Point, by the label and base URL its catalog knows it
/// by. The base URL is what identifies it across catalogs.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
pub struct Origin {
    label: String,
    base_url: String,
}

/// The values a resource has for a field a facet filtered on.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct FieldValues {
    path: String,
    /// The field's `sh:name`, when its schema gives one.
    name: Option<String>,
    values: Vec<String>,
}

/// One resource, merged across every source it was found at.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SearchResult {
    iri: String,
    values: Vec<FieldValues>,
    found_at: Vec<Origin>,
}

/// A search's answer: the resources found, and how every source fared.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SearchResponse {
    results: Vec<SearchResult>,
    sources: Vec<SourceReport>,
}

/// The values of each field filtered on, by field path, for one resource.
type ValuesByPath = BTreeMap<String, BTreeSet<String>>;

/// Results being merged: by IRI, with the values and origins of every copy found.
#[derive(Default)]
struct Merged {
    resources: BTreeMap<String, (ValuesByPath, BTreeSet<Origin>)>,
    names: BTreeMap<String, String>,
}

impl Merged {
    fn add(
        &mut self,
        iri: String,
        values: ValuesByPath,
        origins: impl IntoIterator<Item = Origin>,
    ) {
        let (merged_values, merged_origins) = self.resources.entry(iri).or_default();
        for (path, found) in values {
            merged_values.entry(path).or_default().extend(found);
        }
        merged_origins.extend(origins);
    }

    /// Remembers a field's name, keeping the first one seen for a path.
    fn name(&mut self, path: &str, name: Option<&str>) {
        if let Some(name) = name {
            self.names
                .entry(path.to_owned())
                .or_insert_with(|| name.to_owned());
        }
    }

    fn into_results(self) -> Vec<SearchResult> {
        let names = self.names;
        self.resources
            .into_iter()
            .map(|(iri, (values, origins))| SearchResult {
                iri,
                values: values
                    .into_iter()
                    .map(|(path, values)| FieldValues {
                        name: names.get(&path).cloned(),
                        path,
                        values: values.into_iter().collect(),
                    })
                    .collect(),
                found_at: origins.into_iter().collect(),
            })
            .collect()
    }
}

/// Reads a Metadata Point's SPARQL results into resources with their values. `columns[i]` is the
/// field whose values are in variable `?f{i}`. `None` when the answer isn't SPARQL results.
fn read_hits(body: &[u8], columns: &[String]) -> Option<BTreeMap<String, ValuesByPath>> {
    let mut hits: BTreeMap<String, ValuesByPath> = BTreeMap::new();
    for solution in solutions(body)? {
        let solution = solution.ok()?;
        let Some(Term::NamedNode(resource)) = solution.get("resource") else {
            continue;
        };
        let values = hits.entry(resource.as_str().to_owned()).or_default();
        for (index, path) in columns.iter().enumerate() {
            let found = values.entry(path.clone()).or_default();
            if let Some(term) = solution.get(column_variable(index).as_str()) {
                found.insert(term_text(term));
            }
        }
    }
    Some(hits)
}

/// Merges what every source answered with. A source whose answer isn't usable is reported as
/// failed; a nested catalog's own sources become the children of its report.
fn build_response(
    outcomes: &[(MetadataPointSource, SourceOutcome)],
    compiled: &CompiledSearch,
    names: &BTreeMap<String, Option<String>>,
) -> SearchResponse {
    let mut merged = Merged::default();
    for (path, name) in names {
        merged.name(path, name.as_deref());
    }

    let mut sources = Vec::new();
    for (source, outcome) in outcomes {
        let mut report = SourceReport::new(source, outcome.status());
        if let SourceOutcome::Answered(body) = outcome {
            if let Some(children) = answer_from(source, body, compiled, &mut merged) {
                report = report.with_children(children);
            } else {
                tracing::warn!(source = %source.label, "federated source returned an unreadable search answer");
                report = SourceReport::new(source, SourceStatus::Failed);
            }
        }
        sources.push(report);
    }
    SourceReport::sort(&mut sources);
    SearchResponse {
        results: merged.into_results(),
        sources,
    }
}

/// Adds one answered source's resources to `merged`. Returns how its own sources fared (empty for
/// a Metadata Point), or `None` if the answer can't be read; nothing is added in that case.
fn answer_from(
    source: &MetadataPointSource,
    body: &[u8],
    compiled: &CompiledSearch,
    merged: &mut Merged,
) -> Option<Vec<SourceReport>> {
    match source.kind {
        SourceKind::MetadataPoint => {
            let hits = read_hits(body, &compiled.columns)?;
            let origin = Origin {
                label: source.label.clone(),
                base_url: source.base_url.clone(),
            };
            for (iri, values) in hits {
                merged.add(iri, values, [origin.clone()]);
            }
            Some(Vec::new())
        }
        SourceKind::FederatedCatalog => {
            let response: SearchResponse = serde_json::from_slice(body).ok()?;
            for result in response.results {
                let mut values = ValuesByPath::new();
                for field in result.values {
                    merged.name(&field.path, field.name.as_deref());
                    values.insert(field.path, field.values.into_iter().collect());
                }
                merged.add(result.iri, values, result.found_at);
            }
            Some(response.sources)
        }
    }
}

/// Runs a search across the active sources.
///
/// # Errors
///
/// Returns an error if the search isn't valid (see [`crate::compile::CompileError`]) or the list
/// of sources can't be read. A source that doesn't answer is reported in the response.
pub async fn run_search(
    state: &AppState,
    request: &SearchRequest,
    context: &FederationContext,
) -> Result<SearchResponse, AppError> {
    let sources = crate::sources::list_active(&state.db).await?;
    if context.is_exhausted(&state.public_base_url) {
        // Nothing may be asked further from here, so there is nothing to validate either.
        let mut sources: Vec<SourceReport> = sources
            .iter()
            .map(|source| SourceReport::new(source, SourceStatus::SkippedLoop))
            .collect();
        SourceReport::sort(&mut sources);
        return Ok(SearchResponse {
            results: Vec::new(),
            sources,
        });
    }

    let ceiling = state.federation_max_results_per_source;
    let limit = request.limit.map_or(ceiling, |limit| limit.min(ceiling));
    let fields = collect_fields(state, context).await?;
    let compiled = compile(
        fields.fields(),
        request.text.as_deref(),
        &request.facets,
        limit,
    )?;
    let names: BTreeMap<String, Option<String>> = fields
        .fields()
        .iter()
        .map(|field| {
            (
                field.path().to_owned(),
                field.representative_shape().name.clone(),
            )
        })
        .collect();

    let forwarded = serde_json::to_string(&SearchRequest {
        text: request.text.clone(),
        facets: request.facets.clone(),
        limit: Some(limit),
    })
    .map_err(|error| AppError::InvalidRequest(error.to_string()))?;
    let outcomes = state
        .federation
        .fan_out_per_source(&sources, &state.public_base_url, context, |source| {
            Some(match source.kind {
                SourceKind::MetadataPoint => OutboundRequest::sparql(compiled.sparql.clone()),
                SourceKind::FederatedCatalog => {
                    OutboundRequest::catalog(CatalogOperation::Search, forwarded.clone())
                }
            })
        })
        .await;
    Ok(build_response(&outcomes, &compiled, &names))
}

/// `POST /api/search` - runs a structured search across the active sources.
///
/// # Errors
///
/// See [`run_search`].
#[utoipa::path(
    post,
    path = "/search",
    operation_id = "search_catalog",
    request_body = SearchRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = SearchResponse),
        (status = axum::http::StatusCode::BAD_REQUEST, body = crate::error::ApiErrorBody),
    )
)]
pub async fn search(
    State(state): State<AppState>,
    Json(request): Json<SearchRequest>,
) -> Result<Json<SearchResponse>, AppError> {
    let context = FederationContext::from_headers(&HeaderMap::new(), state.federation_max_hops);
    Ok(Json(run_search(&state, &request, &context).await?))
}

/// `POST /api/federation/search` - the same, for another catalog that has this one as a source.
///
/// Public like a Metadata Point's SPARQL endpoint, since that catalog has no user token to send;
/// the hop budget and path on the request keep catalogs registered with each other from looping,
/// and the search is validated and bounded exactly like a user's.
///
/// # Errors
///
/// See [`run_search`].
pub async fn federation_search(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<SearchRequest>,
) -> Result<Json<SearchResponse>, AppError> {
    let context = FederationContext::from_headers(&headers, state.federation_max_hops);
    Ok(Json(run_search(&state, &request, &context).await?))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;

    const TITLE: &str = "http://purl.org/dc/terms/title";

    fn source(label: &str, kind: SourceKind) -> MetadataPointSource {
        MetadataPointSource {
            id: Uuid::new_v4(),
            label: label.to_owned(),
            kind,
            base_url: format!("http://{label}.example"),
            endpoint_url: format!("http://{label}.example/endpoint"),
            active: true,
            last_health_check_at: None,
            last_health_status: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    fn compiled() -> CompiledSearch {
        CompiledSearch {
            sparql: String::new(),
            columns: vec![TITLE.to_owned()],
        }
    }

    fn names() -> BTreeMap<String, Option<String>> {
        BTreeMap::from([(TITLE.to_owned(), Some("Title".to_owned()))])
    }

    /// A SPARQL JSON answer with one `(resource, title)` row per entry.
    fn sparql_answer(rows: &[(&str, &str)]) -> SourceOutcome {
        let bindings: Vec<String> = rows
            .iter()
            .map(|(resource, title)| {
                format!(
                    r#"{{"resource":{{"type":"uri","value":"{resource}"}},"f0":{{"type":"literal","value":"{title}"}}}}"#
                )
            })
            .collect();
        SourceOutcome::Answered(
            format!(
                r#"{{"head":{{"vars":["resource","f0"]}},"results":{{"bindings":[{}]}}}}"#,
                bindings.join(",")
            )
            .into_bytes(),
        )
    }

    fn catalog_answer(response: &SearchResponse) -> SourceOutcome {
        SourceOutcome::Answered(serde_json::to_vec(response).expect("serializes"))
    }

    #[test]
    fn a_resource_found_at_two_sources_is_one_result_with_both_origins_and_all_values() {
        let response = build_response(
            &[
                (
                    source("alpha", SourceKind::MetadataPoint),
                    sparql_answer(&[("urn:r1", "Cohort")]),
                ),
                (
                    source("beta", SourceKind::MetadataPoint),
                    sparql_answer(&[("urn:r1", "Kohorte"), ("urn:r2", "Other")]),
                ),
            ],
            &compiled(),
            &names(),
        );

        assert_eq!(response.results.len(), 2);
        let r1 = &response.results[0];
        assert_eq!(r1.iri, "urn:r1");
        assert_eq!(r1.values[0].name.as_deref(), Some("Title"));
        assert_eq!(r1.values[0].values, ["Cohort", "Kohorte"]);
        let origins: Vec<&str> = r1
            .found_at
            .iter()
            .map(|origin| origin.label.as_str())
            .collect();
        assert_eq!(origins, ["alpha", "beta"]);
        assert_eq!(response.results[1].found_at.len(), 1);
    }

    #[test]
    fn a_nested_catalogs_results_and_source_statuses_come_through() {
        let nested = SearchResponse {
            results: vec![SearchResult {
                iri: "urn:r1".to_owned(),
                values: vec![FieldValues {
                    path: TITLE.to_owned(),
                    name: None,
                    values: vec!["Cohort".to_owned()],
                }],
                found_at: vec![Origin {
                    label: "alpha".to_owned(),
                    base_url: "http://alpha.example".to_owned(),
                }],
            }],
            sources: vec![
                SourceReport::new(
                    &source("alpha", SourceKind::MetadataPoint),
                    SourceStatus::Answered,
                ),
                SourceReport::new(
                    &source("down", SourceKind::MetadataPoint),
                    SourceStatus::TimedOut,
                ),
            ],
        };

        let response = build_response(
            &[
                (
                    source("alpha", SourceKind::MetadataPoint),
                    sparql_answer(&[("urn:r1", "Cohort")]),
                ),
                (
                    source("nested", SourceKind::FederatedCatalog),
                    catalog_answer(&nested),
                ),
            ],
            &compiled(),
            &names(),
        );

        assert_eq!(response.results.len(), 1, "alpha reached twice is merged");
        assert_eq!(
            response.results[0].found_at.len(),
            1,
            "one origin, by base URL"
        );
        let nested_report = response
            .sources
            .iter()
            .find(|report| report.label() == "nested")
            .expect("nested reported");
        let children: Vec<SourceStatus> = nested_report
            .children()
            .iter()
            .map(SourceReport::status)
            .collect();
        assert_eq!(children, [SourceStatus::Answered, SourceStatus::TimedOut]);
    }

    #[test]
    fn an_unreadable_answer_counts_as_failed_and_adds_nothing() {
        let response = build_response(
            &[
                (
                    source("alpha", SourceKind::MetadataPoint),
                    SourceOutcome::Answered(b"not sparql results".to_vec()),
                ),
                (
                    source("nested", SourceKind::FederatedCatalog),
                    SourceOutcome::Answered(b"{}".to_vec()),
                ),
                (
                    source("beta", SourceKind::MetadataPoint),
                    SourceOutcome::TimedOut,
                ),
            ],
            &compiled(),
            &names(),
        );

        assert!(response.results.is_empty());
        let statuses: Vec<SourceStatus> =
            response.sources.iter().map(SourceReport::status).collect();
        assert_eq!(
            statuses,
            [
                SourceStatus::Failed,
                SourceStatus::TimedOut,
                SourceStatus::Failed
            ]
        );
    }

    #[test]
    fn a_resource_with_no_value_for_a_field_still_lists_the_field_empty() {
        let answer = SourceOutcome::Answered(
            br#"{"head":{"vars":["resource","f0"]},"results":{"bindings":[{"resource":{"type":"uri","value":"urn:r1"}}]}}"#.to_vec(),
        );

        let response = build_response(
            &[(source("alpha", SourceKind::MetadataPoint), answer)],
            &compiled(),
            &names(),
        );

        assert_eq!(response.results[0].values[0].values, Vec::<String>::new());
    }
}
