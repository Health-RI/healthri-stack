//! What a facet offers: the values a field has across the connected sources (or, for a number
//! field, its smallest and largest value), so a user picks among values that really exist.
//!
//! Like a search, the request names a field the sources declare and never carries SPARQL: it is
//! checked and compiled in [`crate::compile`], sent to every active Metadata Point, and a nested
//! catalog is sent the same request instead, at its own `facet-values` operation. The answers are
//! merged as text, so a value two sources share is offered once, and the response says how every
//! source fared.

use std::collections::BTreeSet;

use axum::Json;
use axum::extract::State;
use axum::http::HeaderMap;
use oxigraph::model::Term;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::AppState;
use crate::compile::{FacetValuesQuery, compile_facet_values};
use crate::error::AppError;
use crate::federation::{
    CatalogOperation, FederationContext, OutboundRequest, SourceOutcome, SourceReport, SourceStatus,
};
use crate::search_fields::collect_fields;
use crate::sources::{MetadataPointSource, SourceKind};
use crate::sparql_results::{read_column, solutions, term_text};

/// How many values a facet is offered when the request doesn't say.
const DEFAULT_FACET_VALUES: u32 = 100;
/// The most values a facet can be offered in one request.
const MAX_FACET_VALUES: u32 = 200;

/// Which field's values to list: those containing `contains` (ignoring case) when given, and at
/// most `limit` of them, which can't exceed what this node allows.
#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
pub struct FacetValuesRequest {
    pub field_path: String,
    #[serde(default)]
    pub contains: Option<String>,
    #[serde(default)]
    pub limit: Option<u32>,
}

/// The smallest and largest value a number field has.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct NumberBounds {
    pub min: f64,
    pub max: f64,
}

impl NumberBounds {
    const fn widen(self, other: Self) -> Self {
        Self {
            min: self.min.min(other.min),
            max: self.max.max(other.max),
        }
    }
}

/// What a facet offers, and how every source fared.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct FacetValuesResponse {
    /// The distinct values, as text, sorted; empty for a number field.
    values: Vec<String>,
    /// Whether `values` holds every matching value the sources that answered have. When it
    /// doesn't, narrowing with `contains` finds the rest.
    complete: bool,
    /// For a number field, its smallest and largest value; none when no source has one.
    bounds: Option<NumberBounds>,
    sources: Vec<SourceReport>,
}

/// The answers being merged.
struct Merged {
    values: BTreeSet<String>,
    complete: bool,
    bounds: Option<NumberBounds>,
}

impl Merged {
    fn add_bounds(&mut self, bounds: Option<NumberBounds>) {
        self.bounds = match (self.bounds, bounds) {
            (Some(known), Some(found)) => Some(known.widen(found)),
            (known, found) => known.or(found),
        };
    }
}

/// An answer that isn't SPARQL results.
struct Unreadable;

/// Reads a Metadata Point's `?min`/`?max` row: `None` when it has no number for the field.
fn read_bounds(body: &[u8]) -> Result<Option<NumberBounds>, Unreadable> {
    let number = |term: Option<&Term>| term.and_then(|term| term_text(term).parse::<f64>().ok());
    for solution in solutions(body).ok_or(Unreadable)? {
        let solution = solution.map_err(|_| Unreadable)?;
        if let (Some(min), Some(max)) = (number(solution.get("min")), number(solution.get("max"))) {
            return Ok(Some(NumberBounds { min, max }));
        }
    }
    Ok(None)
}

/// Adds one answered source to `merged`. Returns how its own sources fared (empty for a Metadata
/// Point), or `None` if the answer can't be read; nothing is added in that case.
fn answer_from(
    source: &MetadataPointSource,
    body: &[u8],
    query: &FacetValuesQuery,
    limit: u32,
    merged: &mut Merged,
) -> Option<Vec<SourceReport>> {
    match (source.kind, query) {
        (SourceKind::MetadataPoint, FacetValuesQuery::Values(_)) => {
            let values = read_column(body, "value")?;
            // Each Metadata Point is asked for one more than the limit, to tell whether it has
            // more.
            if values.len() > usize::try_from(limit).unwrap_or(usize::MAX) {
                merged.complete = false;
            }
            merged.values.extend(values);
            Some(Vec::new())
        }
        (SourceKind::MetadataPoint, FacetValuesQuery::Bounds(_)) => {
            merged.add_bounds(read_bounds(body).ok()?);
            Some(Vec::new())
        }
        (SourceKind::FederatedCatalog, _) => {
            let response: FacetValuesResponse = serde_json::from_slice(body).ok()?;
            merged.complete &= response.complete;
            merged.values.extend(response.values);
            merged.add_bounds(response.bounds);
            Some(response.sources)
        }
    }
}

/// Merges what every source answered with, keeping at most `limit` values.
fn build_response(
    outcomes: &[(MetadataPointSource, SourceOutcome)],
    query: &FacetValuesQuery,
    limit: u32,
) -> FacetValuesResponse {
    let mut merged = Merged {
        values: BTreeSet::new(),
        complete: true,
        bounds: None,
    };
    let mut sources = Vec::new();
    for (source, outcome) in outcomes {
        let mut report = SourceReport::new(source, outcome.status());
        if let SourceOutcome::Answered(body) = outcome {
            if let Some(children) = answer_from(source, body, query, limit, &mut merged) {
                report = report.with_children(children);
            } else {
                tracing::warn!(source = %source.label, "federated source returned unreadable facet values");
                report = SourceReport::new(source, SourceStatus::Failed);
            }
        }
        sources.push(report);
    }
    SourceReport::sort(&mut sources);

    let keep = usize::try_from(limit).unwrap_or(usize::MAX);
    let complete = merged.complete && merged.values.len() <= keep;
    FacetValuesResponse {
        values: merged.values.into_iter().take(keep).collect(),
        complete,
        bounds: merged.bounds,
        sources,
    }
}

/// Lists what a facet on the requested field offers, across the active sources.
///
/// # Errors
///
/// Returns an error if the request isn't valid (see [`crate::compile::CompileError`]) or the list
/// of sources can't be read. A source that doesn't answer is reported in the response.
pub async fn run_facet_values(
    state: &AppState,
    request: &FacetValuesRequest,
    context: &FederationContext,
) -> Result<FacetValuesResponse, AppError> {
    let sources = crate::sources::list_active(&state.db).await?;
    if context.is_exhausted(&state.public_base_url) {
        // Nothing may be asked further from here, so there is nothing to validate either.
        let mut sources: Vec<SourceReport> = sources
            .iter()
            .map(|source| SourceReport::new(source, SourceStatus::SkippedLoop))
            .collect();
        SourceReport::sort(&mut sources);
        return Ok(FacetValuesResponse {
            values: Vec::new(),
            complete: true,
            bounds: None,
            sources,
        });
    }

    let limit = request
        .limit
        .map_or(DEFAULT_FACET_VALUES, |limit| limit.min(MAX_FACET_VALUES));
    let fields = collect_fields(state, context).await?;
    let query = compile_facet_values(
        fields.fields(),
        &request.field_path,
        request.contains.as_deref(),
        limit + 1,
    )?;
    let forwarded = serde_json::to_string(&FacetValuesRequest {
        field_path: request.field_path.clone(),
        contains: request.contains.clone(),
        limit: Some(limit),
    })
    .map_err(|error| AppError::InvalidRequest(error.to_string()))?;

    let outcomes = state
        .federation
        .fan_out_per_source(&sources, &state.public_base_url, context, |source| {
            Some(match (source.kind, &query) {
                (
                    SourceKind::MetadataPoint,
                    FacetValuesQuery::Values(sparql) | FacetValuesQuery::Bounds(sparql),
                ) => OutboundRequest::sparql(sparql.clone()),
                (SourceKind::FederatedCatalog, _) => {
                    OutboundRequest::catalog(CatalogOperation::FacetValues, forwarded.clone())
                }
            })
        })
        .await;
    Ok(build_response(&outcomes, &query, limit))
}

/// `POST /api/search/facet-values` - what a facet on a field offers, across the active sources.
///
/// # Errors
///
/// See [`run_facet_values`].
#[utoipa::path(
    post,
    path = "/search/facet-values",
    operation_id = "search_facet_values",
    request_body = FacetValuesRequest,
    responses(
        (status = axum::http::StatusCode::OK, body = FacetValuesResponse),
        (status = axum::http::StatusCode::BAD_REQUEST, body = crate::error::ApiErrorBody),
    )
)]
pub async fn facet_values(
    State(state): State<AppState>,
    Json(request): Json<FacetValuesRequest>,
) -> Result<Json<FacetValuesResponse>, AppError> {
    let context = FederationContext::from_headers(&HeaderMap::new(), state.federation_max_hops);
    Ok(Json(run_facet_values(&state, &request, &context).await?))
}

/// `POST /api/federation/facet-values` - the same, for another catalog that has this one as a
/// source.
///
/// Public like a Metadata Point's SPARQL endpoint, since that catalog has no user token to send;
/// the request is validated and bounded exactly like a user's, and the hop budget and path on it
/// keep catalogs registered with each other from looping.
///
/// # Errors
///
/// See [`run_facet_values`].
pub async fn federation_facet_values(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<FacetValuesRequest>,
) -> Result<Json<FacetValuesResponse>, AppError> {
    let context = FederationContext::from_headers(&headers, state.federation_max_hops);
    Ok(Json(run_facet_values(&state, &request, &context).await?))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;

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

    fn values_query() -> FacetValuesQuery {
        FacetValuesQuery::Values(String::new())
    }

    fn bounds_query() -> FacetValuesQuery {
        FacetValuesQuery::Bounds(String::new())
    }

    /// A SPARQL JSON answer with one row per binding set, each `(variable, value)`.
    fn sparql_answer(rows: &[&[(&str, &str)]]) -> SourceOutcome {
        let bindings: Vec<String> = rows
            .iter()
            .map(|row| {
                let cells: Vec<String> = row
                    .iter()
                    .map(|(variable, value)| {
                        format!(r#""{variable}":{{"type":"literal","value":"{value}"}}"#)
                    })
                    .collect();
                format!("{{{}}}", cells.join(","))
            })
            .collect();
        SourceOutcome::Answered(
            format!(
                r#"{{"head":{{"vars":["value","min","max"]}},"results":{{"bindings":[{}]}}}}"#,
                bindings.join(",")
            )
            .into_bytes(),
        )
    }

    fn values_answer(values: &[&str]) -> SourceOutcome {
        let rows: Vec<Vec<(&str, &str)>> =
            values.iter().map(|&value| vec![("value", value)]).collect();
        let rows: Vec<&[(&str, &str)]> = rows.iter().map(Vec::as_slice).collect();
        sparql_answer(&rows)
    }

    fn catalog_answer(response: &FacetValuesResponse) -> SourceOutcome {
        SourceOutcome::Answered(serde_json::to_vec(response).expect("serializes"))
    }

    #[test]
    fn values_from_every_source_are_merged_sorted_and_offered_once() {
        let response = build_response(
            &[
                (
                    source("alpha", SourceKind::MetadataPoint),
                    values_answer(&["urn:b", "urn:a"]),
                ),
                (
                    source("beta", SourceKind::MetadataPoint),
                    values_answer(&["urn:a", "urn:c"]),
                ),
            ],
            &values_query(),
            10,
        );

        assert_eq!(response.values, ["urn:a", "urn:b", "urn:c"]);
        assert!(response.complete);
        assert_eq!(response.bounds, None);
    }

    #[test]
    fn more_values_than_the_limit_are_cut_and_flagged_incomplete() {
        let merged_over = build_response(
            &[
                (
                    source("alpha", SourceKind::MetadataPoint),
                    values_answer(&["a", "b"]),
                ),
                (
                    source("beta", SourceKind::MetadataPoint),
                    values_answer(&["c"]),
                ),
            ],
            &values_query(),
            2,
        );
        assert_eq!(merged_over.values, ["a", "b"]);
        assert!(!merged_over.complete);

        let one_over = build_response(
            &[(
                source("alpha", SourceKind::MetadataPoint),
                values_answer(&["a", "b", "c"]),
            )],
            &values_query(),
            2,
        );
        assert!(
            !one_over.complete,
            "a source with one more than the limit has more"
        );
    }

    #[test]
    fn number_bounds_are_widened_across_sources() {
        let response = build_response(
            &[
                (
                    source("alpha", SourceKind::MetadataPoint),
                    sparql_answer(&[&[("min", "16"), ("max", "200")]]),
                ),
                (
                    source("beta", SourceKind::MetadataPoint),
                    sparql_answer(&[&[("min", "40.5"), ("max", "72359")]]),
                ),
                (
                    source("empty", SourceKind::MetadataPoint),
                    sparql_answer(&[&[]]),
                ),
            ],
            &bounds_query(),
            10,
        );

        assert_eq!(
            response.bounds,
            Some(NumberBounds {
                min: 16.0,
                max: 72359.0
            })
        );
        assert!(response.values.is_empty());
    }

    #[test]
    fn a_nested_catalogs_values_bounds_and_statuses_come_through() {
        let nested = FacetValuesResponse {
            values: vec!["urn:b".to_owned()],
            complete: false,
            bounds: None,
            sources: vec![
                SourceReport::new(
                    &source("gamma", SourceKind::MetadataPoint),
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
                    values_answer(&["urn:a"]),
                ),
                (
                    source("nested", SourceKind::FederatedCatalog),
                    catalog_answer(&nested),
                ),
            ],
            &values_query(),
            10,
        );

        assert_eq!(response.values, ["urn:a", "urn:b"]);
        assert!(!response.complete, "the nested catalog had more");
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
            &values_query(),
            10,
        );

        assert!(response.values.is_empty());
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
}
