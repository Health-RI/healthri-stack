//! The DCAT-aware layer on top of the generic [`crate::federation`] engine.
//!
//! Builds this instance's one flattened `dcat:Catalog` (RDF, `GET /api/catalog`) and its JSON
//! search view (`GET /api/search`) from live federated queries against every registered source —
//! never from locally stored data.
//!
//! Both endpoints share [`federated_catalog_turtle`], which fans out a per-source CONSTRUCT query
//! (tagging each dataset with `dct:source` before anything is merged, since that tagging needs to
//! know which source a given triple came from — unlike the generic, source-oblivious
//! `/api/search/sparql` proxy) and caches the merged result briefly. `/api/catalog` *is* this
//! node's FDP self-description: a dereferenceable, content-negotiated `dcat:Catalog` resource
//! describing itself and its datasets is exactly what a higher-level catalog needs to treat this
//! instance as just another source.

use std::collections::{BTreeMap, BTreeSet};

use axum::Json;
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use dcat::query::SearchParams;
use oxigraph::model::Term;
use oxigraph::sparql::results::{
    QueryResultsFormat, QueryResultsParser, ReaderQueryResultsParserOutput,
};
use serde::{Deserialize, Serialize};
use triple_store::TripleStore;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::federation::{FederationContext, SourceOutcome, SourceStatus};
use crate::sources::FdpSource;

#[derive(Debug, Deserialize, IntoParams)]
pub struct SearchQuery {
    text: Option<String>,
    theme: Option<String>,
    limit: Option<u32>,
}

impl SearchQuery {
    /// `max_results_per_source` is both the default and the ceiling for `limit`, so a caller
    /// can ask for fewer results per source but never more than this node allows.
    fn into_search_params(self, max_results_per_source: u32) -> SearchParams {
        SearchParams {
            text: self.text,
            theme: self.theme,
            limit: self.limit.map_or(max_results_per_source, |limit| {
                limit.min(max_results_per_source)
            }),
        }
    }
}

#[derive(Debug, Clone, Hash, Eq, PartialEq)]
pub struct CatalogCacheKey {
    text: Option<String>,
    theme: Option<String>,
    limit: u32,
    /// The sources the result was built from, so adding, removing or deactivating one never
    /// serves a result that still reflects the old set.
    source_ids: Vec<Uuid>,
}

impl CatalogCacheKey {
    fn new(search: &SearchParams, sources: &[FdpSource]) -> Self {
        let mut source_ids: Vec<Uuid> = sources.iter().map(|source| source.id).collect();
        source_ids.sort_unstable();
        Self {
            text: search.text.clone(),
            theme: search.theme.clone(),
            limit: search.limit,
            source_ids,
        }
    }
}

/// One dataset, merged by IRI across every source that returned it.
#[derive(Debug, Serialize, ToSchema)]
pub struct DatasetSummary {
    id: String,
    title: String,
    description: Option<String>,
    /// Every source this dataset was found at, sorted.
    sources: Vec<String>,
}

/// How one connected source fared in a search.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SourceReport {
    id: Uuid,
    label: String,
    status: SourceStatus,
}

/// `GET /api/search`'s response: the merged results, plus per-source status so an unreachable
/// source reads as "didn't answer" rather than "has nothing".
#[derive(Debug, Serialize, ToSchema)]
pub struct SearchResponse {
    results: Vec<DatasetSummary>,
    sources: Vec<SourceReport>,
}

/// A merged federated result with the per-source status it was built from, cached together so a
/// cache hit reports the same source statuses as the fetch that produced it.
#[derive(Debug, Clone)]
pub struct CachedCatalog {
    turtle: String,
    sources: Vec<SourceReport>,
}

fn catalog_iri(public_base_url: &str) -> String {
    format!("{}/api/catalog", public_base_url.trim_end_matches('/'))
}

/// Builds (or returns a cached copy of) the merged Turtle document for `search`, with how each
/// source fared: one CONSTRUCT
/// query per active, reachable source — each tagging its datasets with its own `dct:source` —
/// fanned out via [`crate::federation::FederationEngine::fan_out_per_source`] and merged.
///
/// Always a fresh top-of-chain federation call (no incoming cycle-prevention headers to
/// respect): this is only ever reached by a direct client — `federated-catalog-client`, an operator, or a
/// higher-level catalog choosing to harvest this node conventionally over
/// `/api/catalog` rather than through the SPARQL fan-out proxy — never as a forwarded hop inside
/// someone else's federated query.
async fn federated_catalog_turtle(
    state: &AppState,
    search: &SearchParams,
) -> Result<CachedCatalog, AppError> {
    let sources = crate::sources::list_active(&state.db).await?;
    let cache_key = CatalogCacheKey::new(search, &sources);
    if let Some(cached) = state.catalog_cache.get(&cache_key).await {
        return Ok(cached);
    }

    let catalog_iri = catalog_iri(&state.public_base_url);
    let context = FederationContext::from_headers(&HeaderMap::new(), state.federation_max_hops);

    let per_source_bodies = state
        .federation
        .fan_out_per_source(
            "text/turtle",
            &sources,
            &state.public_base_url,
            &context,
            |source| {
                dcat::query::build_dataset_construct_query(&catalog_iri, &source.base_url, search)
                    .ok()
            },
        )
        .await;

    let mut sources: Vec<SourceReport> = per_source_bodies
        .iter()
        .map(|(source, outcome)| SourceReport {
            id: source.id,
            label: source.label.clone(),
            status: outcome.status(),
        })
        .collect();
    sources.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));

    let documents: Vec<String> = per_source_bodies
        .into_iter()
        .filter_map(|(_, outcome)| match outcome {
            SourceOutcome::Answered(body) => String::from_utf8(body).ok(),
            _ => None,
        })
        .collect();
    let refs: Vec<&str> = documents.iter().map(String::as_str).collect();
    let turtle = shacl_validation::merge_turtle(&refs)
        .map_err(|error| AppError::MergeFailed(error.to_string()))?;

    let catalog = CachedCatalog { turtle, sources };
    state.catalog_cache.insert(cache_key, catalog.clone()).await;
    Ok(catalog)
}

/// `GET /api/catalog` — this node's aggregated, flattened `dcat:Catalog`, RDF content-negotiated
/// (defaulting to Turtle, same as `fair-data-point-server`'s own resource endpoints).
///
/// # Errors
///
/// Returns an error if any registered source fails to answer, or if the merged federated result
/// fails to reserialize into the negotiated RDF format.
pub async fn get_catalog(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let search = query.into_search_params(state.federation_max_results_per_source);
    let merged = federated_catalog_turtle(&state, &search).await?.turtle;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, |error| {
        AppError::MergeFailed(error.to_string())
    })
}

/// `GET /api/search` — the same federated data as [`get_catalog`], as a JSON DTO for
/// `federated-catalog-client` rather than raw RDF or SPARQL-results JSON.
///
/// A source that doesn't answer never fails the search; it shows up in `sources` with a
/// non-`answered` status instead.
///
/// # Errors
///
/// Returns an error if any registered source fails to answer, or if the merged federated result
/// fails to parse back out as dataset rows.
#[utoipa::path(
    get,
    path = "/search",
    operation_id = "search_catalog",
    params(SearchQuery),
    responses((status = axum::http::StatusCode::OK, body = SearchResponse))
)]
pub async fn search(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, AppError> {
    let search = query.into_search_params(state.federation_max_results_per_source);
    let CachedCatalog {
        turtle: merged,
        sources,
    } = federated_catalog_turtle(&state, &search).await?;
    let graph_iri = catalog_iri(&state.public_base_url);

    let store =
        TripleStore::open_in_memory().map_err(|error| AppError::MergeFailed(error.to_string()))?;
    store
        .load_turtle(&graph_iri, &merged)
        .map_err(|error| AppError::MergeFailed(error.to_string()))?;

    let select = format!(
        "PREFIX dcat: <{dcat_ns}>\nPREFIX dct: <{dct_ns}>\n\
         SELECT ?dataset ?title ?description ?source WHERE {{\n\
         \x20 <{graph_iri}> dcat:dataset ?dataset .\n\
         \x20 ?dataset dct:title ?title .\n\
         \x20 OPTIONAL {{ ?dataset dct:description ?description }}\n\
         \x20 OPTIONAL {{ ?dataset dct:source ?source }}\n\
         }}",
        dcat_ns = dcat::vocab::DCAT_NS,
        dct_ns = dcat::vocab::DCT_NS,
    );
    let outcome = store
        .query(&select, &["application/sparql-results+json"])
        .map_err(|error| AppError::MergeFailed(error.to_string()))?;

    let results = parse_dataset_summaries(&outcome.body)?;
    Ok(Json(SearchResponse { results, sources }))
}

/// Parses the SELECT rows into one [`DatasetSummary`] per dataset IRI: the same dataset reached
/// through several sources (or several paths) yields several rows, which are merged here.
fn parse_dataset_summaries(json_body: &[u8]) -> Result<Vec<DatasetSummary>, AppError> {
    let parsed = QueryResultsParser::from_format(QueryResultsFormat::Json)
        .for_reader(json_body)
        .map_err(|error| AppError::MergeFailed(error.to_string()))?;
    let ReaderQueryResultsParserOutput::Solutions(solutions) = parsed else {
        return Ok(Vec::new());
    };

    let mut by_id: BTreeMap<String, (String, Option<String>, BTreeSet<String>)> = BTreeMap::new();
    for solution in solutions {
        let solution = solution.map_err(|error| AppError::MergeFailed(error.to_string()))?;
        let (Some(id), Some(title)) = (
            solution.get("dataset").map(term_to_string),
            solution.get("title").map(term_to_string),
        ) else {
            continue;
        };
        let description = solution.get("description").map(term_to_string);
        let source = solution.get("source").map(term_to_string);

        let (merged_title, merged_description, sources) = by_id
            .entry(id)
            .or_insert_with(|| (title.clone(), None, BTreeSet::new()));
        // Sources may title the same dataset differently; the lexicographically smallest title
        // and description win, so the choice doesn't depend on the order sources answered in.
        if title < *merged_title {
            merged_title.clone_from(&title);
        }
        if let Some(description) = description
            && merged_description
                .as_ref()
                .is_none_or(|current| description < *current)
        {
            *merged_description = Some(description);
        }
        sources.extend(source);
    }

    Ok(by_id
        .into_iter()
        .map(|(id, (title, description, sources))| DatasetSummary {
            id,
            title,
            description,
            sources: sources.into_iter().collect(),
        })
        .collect())
}

fn term_to_string(term: &Term) -> String {
    match term {
        Term::NamedNode(node) => node.as_str().to_owned(),
        Term::Literal(literal) => literal.value().to_owned(),
        other => other.to_string(),
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::parse_dataset_summaries;

    fn row(dataset: &str, title: &str, source: &str) -> String {
        format!(
            r#"{{"dataset":{{"type":"uri","value":"{dataset}"}},"title":{{"type":"literal","value":"{title}"}},"source":{{"type":"uri","value":"{source}"}}}}"#
        )
    }

    fn body(rows: &[String]) -> Vec<u8> {
        format!(
            r#"{{"head":{{"vars":["dataset","title","source"]}},"results":{{"bindings":[{}]}}}}"#,
            rows.join(",")
        )
        .into_bytes()
    }

    #[test]
    fn merges_the_same_dataset_found_at_several_sources() {
        let rows = [
            row("http://x/d1", "Beta title", "http://fdp-b"),
            row("http://x/d1", "Alpha title", "http://fdp-a"),
            row("http://x/d2", "Other", "http://fdp-a"),
        ];

        let summaries = parse_dataset_summaries(&body(&rows)).expect("parses");

        assert_eq!(summaries.len(), 2, "one summary per dataset IRI");
        let d1 = &summaries[0];
        assert_eq!(d1.id, "http://x/d1");
        assert_eq!(d1.title, "Alpha title");
        assert_eq!(d1.sources, ["http://fdp-a", "http://fdp-b"]);
    }

    #[test]
    fn the_same_source_is_listed_once() {
        let rows = [
            row("http://x/d1", "T", "http://fdp-a"),
            row("http://x/d1", "T", "http://fdp-a"),
        ];

        let summaries = parse_dataset_summaries(&body(&rows)).expect("parses");

        assert_eq!(summaries[0].sources, ["http://fdp-a"]);
    }
}
