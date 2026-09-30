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

use crate::AppState;
use crate::error::AppError;
use crate::federation::FederationContext;

#[derive(Debug, Deserialize, IntoParams)]
pub struct SearchQuery {
    text: Option<String>,
    theme: Option<String>,
    limit: Option<u32>,
}

impl SearchQuery {
    fn into_search_params(self) -> SearchParams {
        SearchParams {
            text: self.text,
            theme: self.theme,
            limit: self.limit.unwrap_or(100),
        }
    }
}

#[derive(Debug, Clone, Hash, Eq, PartialEq)]
pub struct CatalogCacheKey {
    text: Option<String>,
    theme: Option<String>,
    limit: u32,
}

impl CatalogCacheKey {
    fn new(search: &SearchParams) -> Self {
        Self {
            text: search.text.clone(),
            theme: search.theme.clone(),
            limit: search.limit,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct DatasetSummary {
    id: String,
    title: String,
    description: Option<String>,
    source: Option<String>,
}

fn catalog_iri(public_base_url: &str) -> String {
    format!("{}/api/catalog", public_base_url.trim_end_matches('/'))
}

/// Builds (or returns a cached copy of) the merged Turtle document for `search`: one CONSTRUCT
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
) -> Result<String, AppError> {
    let cache_key = CatalogCacheKey::new(search);
    if let Some(cached) = state.catalog_cache.get(&cache_key).await {
        return Ok(cached);
    }

    let sources = crate::sources::list_active(&state.db).await?;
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

    let documents: Vec<String> = per_source_bodies
        .into_iter()
        .filter_map(|(_, body)| String::from_utf8(body).ok())
        .collect();
    let refs: Vec<&str> = documents.iter().map(String::as_str).collect();
    let merged = shacl_validation::merge_turtle(&refs)
        .map_err(|error| AppError::MergeFailed(error.to_string()))?;

    state.catalog_cache.insert(cache_key, merged.clone()).await;
    Ok(merged)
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
    let merged = federated_catalog_turtle(&state, &query.into_search_params()).await?;
    rdf_negotiation::negotiate_rdf_only(&headers, &merged, |error| {
        AppError::MergeFailed(error.to_string())
    })
}

/// `GET /api/search` — the same federated data as [`get_catalog`], as a JSON DTO for
/// `federated-catalog-client` rather than raw RDF or SPARQL-results JSON.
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
    responses((status = axum::http::StatusCode::OK, body = Vec<DatasetSummary>))
)]
pub async fn search(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<Vec<DatasetSummary>>, AppError> {
    let merged = federated_catalog_turtle(&state, &query.into_search_params()).await?;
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

    parse_dataset_summaries(&outcome.body).map(Json)
}

fn parse_dataset_summaries(json_body: &[u8]) -> Result<Vec<DatasetSummary>, AppError> {
    let parsed = QueryResultsParser::from_format(QueryResultsFormat::Json)
        .for_reader(json_body)
        .map_err(|error| AppError::MergeFailed(error.to_string()))?;
    let ReaderQueryResultsParserOutput::Solutions(solutions) = parsed else {
        return Ok(Vec::new());
    };

    let mut summaries = Vec::new();
    for solution in solutions {
        let solution = solution.map_err(|error| AppError::MergeFailed(error.to_string()))?;
        let (Some(id), Some(title)) = (
            solution.get("dataset").map(term_to_string),
            solution.get("title").map(term_to_string),
        ) else {
            continue;
        };
        summaries.push(DatasetSummary {
            id,
            title,
            description: solution.get("description").map(term_to_string),
            source: solution.get("source").map(term_to_string),
        });
    }
    Ok(summaries)
}

fn term_to_string(term: &Term) -> String {
    match term {
        Term::NamedNode(node) => node.as_str().to_owned(),
        Term::Literal(literal) => literal.value().to_owned(),
        other => other.to_string(),
    }
}
