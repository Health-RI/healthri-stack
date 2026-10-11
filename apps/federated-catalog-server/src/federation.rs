//! The generic SPARQL fan-out engine.
//!
//! Given any SPARQL query, relays it to every registered, reachable `fdp_sources` row and merges
//! the responses. Deliberately has no DCAT awareness — it doesn't know or care whether the query
//! it's asked to run is the canonical dataset-search CONSTRUCT template from `dcat::query`, or an
//! ad hoc query from an operator — that DCAT-specific shaping happens one layer up, in
//! `catalog.rs`.
//!
//! This is also what makes recursion free: a parent `federated-catalog-server` registers *this* instance as
//! one of its own sources and sends it the exact same query it would send any leaf FDP. This
//! engine doesn't need to know it's talking to a parent — it just fans the query out again to its
//! own sources, one layer of the hierarchy at a time. See "Cycle prevention" below for how that
//! stays bounded rather than recursing forever between mutually-registered catalogs.

use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use moka::future::Cache;
use oxigraph::sparql::SparqlEvaluator;
use oxigraph::sparql::results::{
    QueryResultsFormat, QueryResultsParser, QueryResultsSerializer, ReaderQueryResultsParserOutput,
};
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use triple_store::QueryOutcome;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::AppState;
use crate::error::AppError;
use crate::sources::FdpSource;

/// Carries how many hops a federated query has left, and which nodes it has already passed
/// through, entirely as HTTP headers between `federated-catalog-server` instances — a private protocol
/// extension invisible to (and harmlessly ignorable by) any plain leaf FDP, which never forwards
/// a query anywhere and so never needs to understand these.
const FEDERATION_TTL_HEADER: &str = "x-gdi-federation-ttl";
const FEDERATION_PATH_HEADER: &str = "x-gdi-federation-path";

const MEDIA_TYPE_SPARQL_RESULTS_JSON: &str = "application/sparql-results+json";

/// The query a health check sends: valid SPARQL that any endpoint can answer without touching data.
const PROBE_QUERY: &str = "ASK {}";

#[derive(Debug, thiserror::Error)]
pub enum FederationError {
    #[error("invalid SPARQL query: {0}")]
    InvalidQuery(String),
    #[error("failed to merge federated results: {0}")]
    MergeFailed(String),
    #[error("failed to build federation HTTP client: {0}")]
    ClientBuildFailed(String),
}

/// Cycle-prevention state carried on a federated request.
///
/// See the module-level "Cycle prevention" note. Parsed from inbound headers, defaulting to a
/// fresh top-of-chain query (`FEDERATION_MAX_HOPS`, no visited nodes yet) when a caller —
/// `federated-catalog-client`, `curl`, or any other non-federating client — sends none of this.
#[derive(Debug, Clone)]
pub struct FederationContext {
    ttl: u32,
    path: Vec<String>,
}

impl FederationContext {
    #[must_use]
    pub fn from_headers(headers: &HeaderMap, default_ttl: u32) -> Self {
        let ttl = headers
            .get(FEDERATION_TTL_HEADER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse().ok())
            .unwrap_or(default_ttl);
        let path = headers
            .get(FEDERATION_PATH_HEADER)
            .and_then(|value| value.to_str().ok())
            .map(|value| {
                value
                    .split(',')
                    .map(str::trim)
                    .filter(|segment| !segment.is_empty())
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        Self { ttl, path }
    }

    fn contains(&self, base_url: &str) -> bool {
        self.path.iter().any(|visited| visited == base_url)
    }

    /// Whether this is a fresh top-of-chain query (no visited nodes yet) — the only shape of
    /// request this engine caches, since a forwarded/nested call's result is only meaningful to
    /// that one specific caller and chain position, not safe to reuse generally.
    const fn is_top_of_chain(&self) -> bool {
        self.path.is_empty()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ResultKind {
    Solutions,
    Boolean,
    Graph,
}

#[derive(Debug, Clone, Hash, Eq, PartialEq)]
struct CacheKey {
    query: String,
    source_ids: Vec<Uuid>,
}

impl CacheKey {
    fn new(sparql: &str, sources: &[FdpSource]) -> Self {
        let mut source_ids: Vec<Uuid> = sources.iter().map(|source| source.id).collect();
        source_ids.sort_unstable();
        Self {
            query: sparql.to_owned(),
            source_ids,
        }
    }
}

/// How one source fared in a fan-out, as reported to the caller of a search.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SourceStatus {
    /// The source responded successfully and its results are included.
    Answered,
    /// The source didn't respond within the per-source timeout.
    TimedOut,
    /// The source was unreachable, returned an error, or sent an unusable or oversized response.
    Failed,
    /// Not queried, to keep the federation loop-free: the hop budget is spent, or this node or
    /// the source is already on the query's path.
    SkippedLoop,
}

/// How one connected source fared in a search, as reported to the caller.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct SourceReport {
    id: Uuid,
    label: String,
    status: SourceStatus,
}

impl SourceReport {
    #[must_use]
    pub fn new(source: &FdpSource, status: SourceStatus) -> Self {
        Self {
            id: source.id,
            label: source.label.clone(),
            status,
        }
    }

    #[must_use]
    pub const fn status(&self) -> SourceStatus {
        self.status
    }

    /// Orders reports by label, so the order doesn't depend on which source answered first.
    pub fn sort(reports: &mut [Self]) {
        reports.sort_by(|a, b| a.label.cmp(&b.label).then(a.id.cmp(&b.id)));
    }

    /// One report per source in `outcomes`, ordered by label.
    #[must_use]
    pub fn sorted(outcomes: &[(FdpSource, SourceOutcome)]) -> Vec<Self> {
        let mut reports: Vec<Self> = outcomes
            .iter()
            .map(|(source, outcome)| Self::new(source, outcome.status()))
            .collect();
        Self::sort(&mut reports);
        reports
    }
}

/// What one source contributed to a fan-out: its raw response body when it answered.
#[derive(Debug)]
pub enum SourceOutcome {
    Answered(Vec<u8>),
    TimedOut,
    Failed,
    SkippedLoop,
}

impl SourceOutcome {
    #[must_use]
    pub const fn status(&self) -> SourceStatus {
        match self {
            Self::Answered(_) => SourceStatus::Answered,
            Self::TimedOut => SourceStatus::TimedOut,
            Self::Failed => SourceStatus::Failed,
            Self::SkippedLoop => SourceStatus::SkippedLoop,
        }
    }
}

/// Bounds on the work a single fan-out may cause, so one slow, huge, or numerous source can't
/// exhaust this node.
#[derive(Debug, Clone, Copy)]
pub struct FederationLimits {
    pub request_timeout: Duration,
    /// How many sources are queried at the same time; the rest wait for a free slot.
    pub max_concurrency: usize,
    /// The largest response body accepted from one source; a larger one counts as failed.
    pub max_response_bytes: usize,
}

#[derive(Debug)]
pub struct FederationEngine {
    client: reqwest::Client,
    cache: Cache<CacheKey, QueryOutcome>,
    limits: FederationLimits,
    concurrency: Arc<Semaphore>,
}

impl FederationEngine {
    /// # Errors
    ///
    /// Returns [`FederationError::ClientBuildFailed`] if the underlying HTTP client fails to
    /// build.
    pub fn new(limits: FederationLimits, cache_ttl: Duration) -> Result<Self, FederationError> {
        let client = reqwest::Client::builder()
            .build()
            .map_err(|error| FederationError::ClientBuildFailed(error.to_string()))?;
        let cache = Cache::builder().time_to_live(cache_ttl).build();
        Ok(Self {
            client,
            cache,
            concurrency: Arc::new(Semaphore::new(limits.max_concurrency)),
            limits,
        })
    }

    /// Runs `sparql` against every source in `sources` (expected to already be filtered to
    /// `active` rows), merges the results, and returns them ready to serve in whichever format
    /// `accepted_media_types` prefers. `self_base_url` is this instance's own identity, used both
    /// to detect a cycle reaching back here and to extend the path sent onward.
    ///
    /// # Errors
    ///
    /// Returns [`FederationError::InvalidQuery`] if `sparql` isn't syntactically valid SPARQL (or
    /// is a SPARQL Update string), or [`FederationError::MergeFailed`] if merging the sources that
    /// did respond fails. A source that times out, errors, or is unreachable is left out of the merge
    /// rather than failing the whole query; this raw SPARQL proxy has nowhere to report which
    /// (the structured search does, via [`SourceStatus`]).
    pub async fn query(
        &self,
        sparql: &str,
        accepted_media_types: &[&str],
        sources: &[FdpSource],
        self_base_url: &str,
        context: FederationContext,
    ) -> Result<QueryOutcome, FederationError> {
        let _ = SparqlEvaluator::new()
            .parse_query(sparql)
            .map_err(|error| FederationError::InvalidQuery(error.to_string()))?;
        let kind = detect_query_kind(sparql);

        let cache_key = context
            .is_top_of_chain()
            .then(|| CacheKey::new(sparql, sources));
        if let Some(key) = &cache_key
            && let Some(cached) = self.cache.get(key).await
        {
            return Ok(cached);
        }

        let internal_accept = match kind {
            ResultKind::Graph => "text/turtle",
            ResultKind::Solutions | ResultKind::Boolean => MEDIA_TYPE_SPARQL_RESULTS_JSON,
        };
        let bodies: Vec<Vec<u8>> = self
            .fan_out_per_source(internal_accept, sources, self_base_url, &context, |_| {
                Some(sparql.to_owned())
            })
            .await
            .into_iter()
            .filter_map(|(_, outcome)| match outcome {
                SourceOutcome::Answered(body) => Some(body),
                _ => None,
            })
            .collect();

        let outcome = match kind {
            ResultKind::Graph => merge_graph(&bodies, accepted_media_types)?,
            ResultKind::Solutions => merge_solutions(&bodies, accepted_media_types)?,
            ResultKind::Boolean => merge_boolean(&bodies, accepted_media_types)?,
        };

        if let Some(key) = cache_key {
            self.cache.insert(key, outcome.clone()).await;
        }
        Ok(outcome)
    }

    /// Low-level fan-out, exposed so `catalog.rs` can reuse the concurrent-fetch and
    /// cycle-prevention machinery for a query that isn't uniform across sources (the aggregated
    /// catalog's `dct:source` tagging needs a *different* CONSTRUCT query per source — the fixed
    /// `source_iri` it embeds — unlike [`Self::query`]'s single query relayed verbatim to
    /// everyone). `build_query` is called once per source that isn't skipped; returning `None`
    /// marks that source [`SourceOutcome::Failed`]. Returns every source in `sources` exactly
    /// once, in completion order, with what it contributed, unmerged — merging is the caller's
    /// job. At most `limits.max_concurrency` sources are queried at the same time.
    pub async fn fan_out_per_source(
        &self,
        accept: &'static str,
        sources: &[FdpSource],
        self_base_url: &str,
        context: &FederationContext,
        build_query: impl Fn(&FdpSource) -> Option<String>,
    ) -> Vec<(FdpSource, SourceOutcome)> {
        // Cycle prevention: this node is already in the chain, or the hop budget is spent —
        // contribute nothing further rather than fanning out again.
        if context.ttl == 0 || context.contains(self_base_url) {
            return sources
                .iter()
                .map(|source| (source.clone(), SourceOutcome::SkippedLoop))
                .collect();
        }

        let outbound_ttl = context.ttl - 1;
        let mut outbound_path = context.path.clone();
        outbound_path.push(self_base_url.to_owned());
        let outbound_path = outbound_path.join(",");

        let mut results = Vec::new();
        let mut join_set = JoinSet::new();
        for source in sources {
            if context.contains(&source.base_url) {
                results.push((source.clone(), SourceOutcome::SkippedLoop));
                continue;
            }
            let Some(sparql) = build_query(source) else {
                results.push((source.clone(), SourceOutcome::Failed));
                continue;
            };
            self.spawn_fetch(
                &mut join_set,
                SourceRequest {
                    source: source.clone(),
                    sparql,
                    accept,
                    limits: self.limits,
                    outbound_ttl,
                    outbound_path: outbound_path.clone(),
                },
            );
        }

        while let Some(joined) = join_set.join_next().await {
            // A panicked task has lost its source, so there is nothing to report for it.
            if let Ok(entry) = joined {
                results.push(entry);
            }
        }
        results
    }

    /// Queries each source with a trivial `ASK` to see whether it answers, without asking it to
    /// fan out any further: a nested catalog is sent an exhausted hop budget, so it answers for
    /// itself and doesn't probe its own sources. Subject to the same concurrency limit as a
    /// search. Returns each source's id with how it fared, in completion order.
    pub async fn probe(
        &self,
        sources: &[FdpSource],
        self_base_url: &str,
    ) -> Vec<(Uuid, SourceStatus)> {
        let mut join_set = JoinSet::new();
        for source in sources {
            self.spawn_fetch(
                &mut join_set,
                SourceRequest {
                    source: source.clone(),
                    sparql: PROBE_QUERY.to_owned(),
                    accept: MEDIA_TYPE_SPARQL_RESULTS_JSON,
                    limits: self.limits,
                    outbound_ttl: 0,
                    outbound_path: self_base_url.to_owned(),
                },
            );
        }
        let mut results = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok((source, outcome)) = joined {
                results.push((source.id, outcome.status()));
            }
        }
        results
    }

    /// Spawns one outbound request onto `join_set`, waiting for a free concurrency slot first.
    fn spawn_fetch(
        &self,
        join_set: &mut JoinSet<(FdpSource, SourceOutcome)>,
        request: SourceRequest,
    ) {
        let client = self.client.clone();
        let concurrency = Arc::clone(&self.concurrency);
        join_set.spawn(async move {
            let source = request.source.clone();
            // The semaphore is never closed, so acquiring only fails if that invariant breaks.
            let outcome = match concurrency.acquire_owned().await {
                Ok(_permit) => fetch_source(&client, request).await,
                Err(_) => SourceOutcome::Failed,
            };
            (source, outcome)
        });
    }
}

/// Everything one outbound request to a source needs.
struct SourceRequest {
    source: FdpSource,
    sparql: String,
    accept: &'static str,
    limits: FederationLimits,
    outbound_ttl: u32,
    outbound_path: String,
}

async fn fetch_source(client: &reqwest::Client, request: SourceRequest) -> SourceOutcome {
    let SourceRequest {
        source,
        sparql,
        accept,
        limits,
        outbound_ttl,
        outbound_path,
    } = request;
    let response = client
        .post(&source.sparql_endpoint_url)
        .timeout(limits.request_timeout)
        .header(CONTENT_TYPE, "application/sparql-query")
        .header(ACCEPT, accept)
        .header(FEDERATION_TTL_HEADER, outbound_ttl.to_string())
        .header(FEDERATION_PATH_HEADER, outbound_path)
        .body(sparql)
        .send()
        .await;

    match response {
        Ok(response) if response.status().is_success() => {
            read_bounded_body(response, limits.max_response_bytes, &source).await
        }
        Ok(response) => {
            tracing::warn!(source = %source.label, status = %response.status(), "federated source returned an error status");
            SourceOutcome::Failed
        }
        Err(error) => {
            tracing::warn!(source = %source.label, error = %error, "federated source request failed");
            failure_outcome(&error)
        }
    }
}

/// Reads a response body chunk by chunk, giving up as soon as it exceeds `max_bytes` rather than
/// buffering whatever a misbehaving source decides to send.
async fn read_bounded_body(
    mut response: reqwest::Response,
    max_bytes: usize,
    source: &FdpSource,
) -> SourceOutcome {
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len() + chunk.len() > max_bytes {
                    tracing::warn!(source = %source.label, max_bytes, "federated source response exceeded the size limit");
                    return SourceOutcome::Failed;
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return SourceOutcome::Answered(body),
            Err(error) => {
                tracing::warn!(source = %source.label, error = %error, "failed to read federated source response body");
                return failure_outcome(&error);
            }
        }
    }
}

fn failure_outcome(error: &reqwest::Error) -> SourceOutcome {
    if error.is_timeout() {
        SourceOutcome::TimedOut
    } else {
        SourceOutcome::Failed
    }
}

/// Determines a query's result kind from its leading keyword, without executing it anywhere —
/// just enough to know which internal `Accept` type to request from sources and how to merge
/// their responses. `sparql` is assumed already syntax-validated by the caller; an unrecognized
/// shape defaults to `Graph`.
fn detect_query_kind(sparql: &str) -> ResultKind {
    let mut rest = sparql.trim_start();
    loop {
        if let Some(after_hash) = rest.strip_prefix('#') {
            rest = after_hash
                .split_once('\n')
                .map_or("", |(_, after)| after)
                .trim_start();
            continue;
        }
        let Some(word_end) = rest.find(char::is_whitespace) else {
            return ResultKind::Graph;
        };
        match rest[..word_end].to_ascii_uppercase().as_str() {
            "PREFIX" | "BASE" => {
                let Some(bracket) = rest.find('>') else {
                    return ResultKind::Graph;
                };
                rest = rest[bracket + 1..].trim_start();
            }
            "SELECT" => return ResultKind::Solutions,
            "ASK" => return ResultKind::Boolean,
            // "CONSTRUCT"/"DESCRIBE", and anything unrecognized, both fall through to Graph —
            // the safer default of the two content families for an unexpected input.
            _ => return ResultKind::Graph,
        }
    }
}

fn negotiate_results_format(accepted: &[&str]) -> QueryResultsFormat {
    accepted
        .iter()
        .find_map(|media_type| QueryResultsFormat::from_media_type(media_type))
        .unwrap_or(QueryResultsFormat::Json)
}

fn merge_solutions(bodies: &[Vec<u8>], accepted: &[&str]) -> Result<QueryOutcome, FederationError> {
    let mut variables = Vec::new();
    let mut rows = Vec::new();
    for body in bodies {
        let parsed = QueryResultsParser::from_format(QueryResultsFormat::Json)
            .for_reader(body.as_slice())
            .map_err(|error| FederationError::MergeFailed(error.to_string()))?;
        if let ReaderQueryResultsParserOutput::Solutions(solutions) = parsed {
            if variables.is_empty() {
                variables = solutions.variables().to_vec();
            }
            for solution in solutions {
                rows.push(
                    solution.map_err(|error| FederationError::MergeFailed(error.to_string()))?,
                );
            }
        }
        // A Boolean body here would mean a source answered inconsistently with what was asked
        // (a Solutions-shaped request) — skipped rather than treated as a fatal error for the
        // whole federated query, same tolerance as an unreachable source.
    }

    let format = negotiate_results_format(accepted);
    let mut writer = QueryResultsSerializer::from_format(format)
        .serialize_solutions_to_writer(Vec::new(), variables)
        .map_err(|error| FederationError::MergeFailed(error.to_string()))?;
    for row in rows {
        writer
            .serialize(&row)
            .map_err(|error| FederationError::MergeFailed(error.to_string()))?;
    }
    let body = writer
        .finish()
        .map_err(|error| FederationError::MergeFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: format.media_type(),
        body,
    })
}

/// Merges federated `ASK` results as a logical OR: the federation as a whole answers "yes" if
/// any source does. With zero contributing sources (a pruned cyclic branch, or nothing
/// reachable) this vacuously answers "no."
fn merge_boolean(bodies: &[Vec<u8>], accepted: &[&str]) -> Result<QueryOutcome, FederationError> {
    let mut any_true = false;
    for body in bodies {
        let parsed = QueryResultsParser::from_format(QueryResultsFormat::Json)
            .for_reader(body.as_slice())
            .map_err(|error| FederationError::MergeFailed(error.to_string()))?;
        if let ReaderQueryResultsParserOutput::Boolean(value) = parsed {
            any_true |= value;
        }
    }
    let format = negotiate_results_format(accepted);
    let body = QueryResultsSerializer::from_format(format)
        .serialize_boolean_to_writer(Vec::new(), any_true)
        .map_err(|error| FederationError::MergeFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: format.media_type(),
        body,
    })
}

fn merge_graph(bodies: &[Vec<u8>], accepted: &[&str]) -> Result<QueryOutcome, FederationError> {
    let documents: Vec<String> = bodies
        .iter()
        .filter_map(|body| String::from_utf8(body.clone()).ok())
        .collect();
    let refs: Vec<&str> = documents.iter().map(String::as_str).collect();
    let merged = shacl_validation::merge_turtle(&refs)
        .map_err(|error| FederationError::MergeFailed(error.to_string()))?;

    match shacl_validation::negotiate_rdf(&merged, accepted) {
        Some(Ok((body, content_type))) => Ok(QueryOutcome { content_type, body }),
        Some(Err(error)) => Err(FederationError::MergeFailed(error.to_string())),
        // Nothing in `accepted` was recognized — default to Turtle, mirroring
        // `TripleStore::query`'s own fallback for CONSTRUCT/DESCRIBE queries.
        None => Ok(QueryOutcome {
            content_type: "text/turtle",
            body: merged.into_bytes(),
        }),
    }
}

const MEDIA_TYPE_SPARQL_QUERY: &str = "application/sparql-query";
const MEDIA_TYPE_FORM_URLENCODED: &str = "application/x-www-form-urlencoded";

#[derive(Debug, Deserialize)]
pub struct SparqlQueryParams {
    query: String,
}

/// Handles `GET /api/search/sparql?query=...` — see [`query_post`] for the request-shape
/// handling this mirrors from `fair-data-point-server`'s own `/api/search/sparql`.
///
/// # Errors
///
/// Returns an error if the query fails to fan out or the merged results fail to serialize.
pub async fn query_get(
    State(state): State<AppState>,
    Query(params): Query<SparqlQueryParams>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    run_query(&state, &params.query, &headers).await
}

/// Handles `POST /api/search/sparql`, dispatching on `Content-Type` per the SPARQL 1.1 Protocol.
///
/// # Errors
///
/// Returns an error if the request body doesn't carry a recognized SPARQL request shape, or if
/// the query fails to fan out or the merged results fail to serialize.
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

    run_query(&state, &query, &headers).await
}

async fn run_query(
    state: &AppState,
    query: &str,
    headers: &HeaderMap,
) -> Result<Response, AppError> {
    let accepted = accepted_media_types(headers);
    let context = FederationContext::from_headers(headers, state.federation_max_hops);
    let sources = crate::sources::list_active(&state.db).await?;
    let outcome = state
        .federation
        .query(query, &accepted, &sources, &state.public_base_url, context)
        .await
        .map_err(AppError::Federation)?;
    Ok(([(CONTENT_TYPE, outcome.content_type)], outcome.body).into_response())
}

fn accepted_media_types(headers: &HeaderMap) -> Vec<&str> {
    headers
        .get(ACCEPT)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(',').map(str::trim).collect())
        .unwrap_or_default()
}

/// Proves the cycle-prevention strategy end to end over real loopback HTTP calls to in-process
/// fake FDPs, rather than only at the unit level — the whole point of this design is to bound
/// what happens *across the wire* between `federated-catalog-server` instances.
#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::{
        FdpSource, FederationContext, FederationEngine, FederationLimits, SourceOutcome,
        SourceStatus,
    };
    use crate::sources::SourceKind;
    use axum::body::Body;
    use axum::http::HeaderMap;
    use axum::http::header::CONTENT_TYPE;
    use axum::response::Response;
    use axum::routing::post;
    use chrono::Utc;
    use std::time::Duration;
    use triple_store::QueryOutcome;
    use uuid::Uuid;

    fn source(base_url: &str) -> FdpSource {
        FdpSource {
            id: Uuid::new_v4(),
            label: base_url.to_owned(),
            kind: SourceKind::Fdp,
            base_url: base_url.to_owned(),
            sparql_endpoint_url: format!("{base_url}/sparql"),
            active: true,
            last_health_check_at: None,
            last_health_status: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    /// Spawns a fake FDP on a loopback port that always answers `/sparql` with `body` (as
    /// `application/sparql-results+json`), and returns its base URL.
    async fn spawn_fixed_response(body: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("local addr");
        let app = axum::Router::new().route(
            "/sparql",
            post(move || async move {
                Response::builder()
                    .header(CONTENT_TYPE, "application/sparql-results+json")
                    .body(Body::from(body))
                    .expect("build response")
            }),
        );
        tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve");
        });
        format!("http://{addr}")
    }

    /// Spawns a fake FDP that echoes the `X-Gdi-Federation-Ttl`/`-Path` headers it received back
    /// as the `ttl`/`path` bindings of a one-row SPARQL result, so a test can assert on exactly
    /// what the engine sent onward.
    async fn spawn_header_echo() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("local addr");
        let app = axum::Router::new().route(
            "/sparql",
            post(|headers: HeaderMap| async move {
                let ttl = headers
                    .get(super::FEDERATION_TTL_HEADER)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or_default()
                    .to_owned();
                let path = headers
                    .get(super::FEDERATION_PATH_HEADER)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or_default()
                    .to_owned();
                let body = format!(
                    r#"{{"head":{{"vars":["ttl","path"]}},"results":{{"bindings":[{{"ttl":{{"type":"literal","value":"{ttl}"}},"path":{{"type":"literal","value":"{path}"}}}}]}}}}"#
                );
                Response::builder()
                    .header(CONTENT_TYPE, "application/sparql-results+json")
                    .body(Body::from(body))
                    .expect("build response")
            }),
        );
        tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve");
        });
        format!("http://{addr}")
    }

    fn limits() -> FederationLimits {
        FederationLimits {
            request_timeout: Duration::from_secs(5),
            max_concurrency: 8,
            max_response_bytes: 1024 * 1024,
        }
    }

    fn engine_with(limits: FederationLimits) -> FederationEngine {
        FederationEngine::new(limits, Duration::from_secs(60)).expect("build engine")
    }

    fn engine() -> FederationEngine {
        engine_with(limits())
    }

    /// Spawns a fake FDP whose `/sparql` waits `delay` before answering with `body`.
    async fn spawn_delayed(delay: Duration, body: &'static str) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("local addr");
        let app = axum::Router::new().route(
            "/sparql",
            post(move || async move {
                tokio::time::sleep(delay).await;
                Response::builder()
                    .header(CONTENT_TYPE, "application/sparql-results+json")
                    .body(Body::from(body))
                    .expect("build response")
            }),
        );
        tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve");
        });
        format!("http://{addr}")
    }

    async fn fan_out(
        engine: &FederationEngine,
        sources: &[FdpSource],
        self_base_url: &str,
        context: &FederationContext,
    ) -> Vec<(FdpSource, SourceOutcome)> {
        engine
            .fan_out_per_source("text/turtle", sources, self_base_url, context, |_| {
                Some("CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }".to_owned())
            })
            .await
    }

    fn status_of(results: &[(FdpSource, SourceOutcome)], source: &FdpSource) -> SourceStatus {
        results
            .iter()
            .find(|(candidate, _)| candidate.id == source.id)
            .expect("source reported")
            .1
            .status()
    }

    fn fresh_context() -> FederationContext {
        FederationContext::from_headers(&HeaderMap::new(), 6)
    }

    fn body_contains(outcome: &QueryOutcome, needle: &str) -> bool {
        std::str::from_utf8(&outcome.body)
            .expect("valid utf8")
            .contains(needle)
    }

    #[tokio::test]
    async fn merges_solutions_from_multiple_reachable_sources() {
        let alice = spawn_fixed_response(
            r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#,
        )
        .await;
        let bob = spawn_fixed_response(
            r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Bob"}}]}}"#,
        )
        .await;
        let sources = vec![source(&alice), source(&bob)];

        let outcome = engine()
            .query(
                "SELECT ?name WHERE { ?s ?p ?name }",
                &["application/sparql-results+json"],
                &sources,
                "http://self.example",
                fresh_context(),
            )
            .await
            .expect("query succeeds");

        assert!(body_contains(&outcome, "Alice"));
        assert!(body_contains(&outcome, "Bob"));
    }

    #[tokio::test]
    async fn tolerates_an_unreachable_source() {
        let alice = spawn_fixed_response(
            r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#,
        )
        .await;
        // Nothing is listening on this port — the request will fail to connect.
        let unreachable = source("http://127.0.0.1:1");
        let sources = vec![source(&alice), unreachable];

        let outcome = engine()
            .query(
                "SELECT ?name WHERE { ?s ?p ?name }",
                &["application/sparql-results+json"],
                &sources,
                "http://self.example",
                fresh_context(),
            )
            .await
            .expect("query succeeds despite one source being unreachable");

        assert!(body_contains(&outcome, "Alice"));
    }

    #[tokio::test]
    async fn ttl_zero_skips_fan_out_entirely() {
        let alice = spawn_fixed_response(
            r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#,
        )
        .await;
        let sources = vec![source(&alice)];
        let context = FederationContext {
            ttl: 0,
            path: Vec::new(),
        };

        let outcome = engine()
            .query(
                "SELECT ?name WHERE { ?s ?p ?name }",
                &["application/sparql-results+json"],
                &sources,
                "http://self.example",
                context,
            )
            .await
            .expect("query succeeds");

        assert!(
            !body_contains(&outcome, "Alice"),
            "a spent hop budget must stop fan-out even though the source is reachable"
        );
    }

    #[tokio::test]
    async fn a_source_already_in_the_path_is_skipped() {
        let alice = spawn_fixed_response(
            r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#,
        )
        .await;
        let sources = vec![source(&alice)];
        // Simulates B (`alice`) having already seen this exact query earlier in the chain — the
        // direct fix for mutual A<->B registration.
        let context = FederationContext {
            ttl: 6,
            path: vec![alice.clone()],
        };

        let outcome = engine()
            .query(
                "SELECT ?name WHERE { ?s ?p ?name }",
                &["application/sparql-results+json"],
                &sources,
                "http://self.example",
                context,
            )
            .await
            .expect("query succeeds");

        assert!(
            !body_contains(&outcome, "Alice"),
            "a source already in the path must be skipped, not asked again"
        );
    }

    #[tokio::test]
    async fn self_base_url_in_path_prevents_any_fan_out() {
        let alice = spawn_fixed_response(
            r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#,
        )
        .await;
        let sources = vec![source(&alice)];
        let self_base_url = "http://self.example";
        // Simulates this exact query having already passed through this node earlier in the
        // chain — a cycle reaching back here, independent of any single source's own identity.
        let context = FederationContext {
            ttl: 6,
            path: vec![self_base_url.to_owned()],
        };

        let outcome = engine()
            .query(
                "SELECT ?name WHERE { ?s ?p ?name }",
                &["application/sparql-results+json"],
                &sources,
                self_base_url,
                context,
            )
            .await
            .expect("query succeeds");

        assert!(
            !body_contains(&outcome, "Alice"),
            "this node already appearing in its own incoming path must stop fan-out entirely"
        );
    }

    #[tokio::test]
    async fn propagates_decremented_ttl_and_extended_path_to_reachable_sources() {
        let echo = spawn_header_echo().await;
        let sources = vec![source(&echo)];
        let context = FederationContext {
            ttl: 6,
            path: vec!["http://upstream.example".to_owned()],
        };

        let outcome = engine()
            .query(
                "SELECT ?ttl ?path WHERE { ?s ?p ?o }",
                &["application/sparql-results+json"],
                &sources,
                "http://self.example",
                context,
            )
            .await
            .expect("query succeeds");

        assert!(
            body_contains(&outcome, "\"5\""),
            "ttl must be decremented by one hop"
        );
        assert!(
            body_contains(&outcome, "http://upstream.example,http://self.example"),
            "the path sent onward must extend the incoming path with this node's own identity"
        );
    }

    const ONE_ROW: &str = r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#;

    #[tokio::test]
    async fn reports_answered_failed_and_timed_out_sources() {
        let answering = source(&spawn_fixed_response(ONE_ROW).await);
        let unreachable = source("http://127.0.0.1:1");
        let slow = source(&spawn_delayed(Duration::from_secs(3), ONE_ROW).await);
        let engine = engine_with(FederationLimits {
            request_timeout: Duration::from_millis(200),
            ..limits()
        });
        let sources = [answering.clone(), unreachable.clone(), slow.clone()];

        let results = fan_out(&engine, &sources, "http://self.example", &fresh_context()).await;

        assert_eq!(results.len(), 3, "every source is reported exactly once");
        assert_eq!(status_of(&results, &answering), SourceStatus::Answered);
        assert_eq!(status_of(&results, &unreachable), SourceStatus::Failed);
        assert_eq!(status_of(&results, &slow), SourceStatus::TimedOut);
    }

    #[tokio::test]
    async fn reports_loop_skips_per_source_and_for_an_exhausted_hop_budget() {
        let on_path = source(&spawn_fixed_response(ONE_ROW).await);
        let other = source(&spawn_fixed_response(ONE_ROW).await);
        let sources = [on_path.clone(), other.clone()];

        let context = FederationContext {
            ttl: 6,
            path: vec![on_path.base_url.clone()],
        };
        let results = fan_out(&engine(), &sources, "http://self.example", &context).await;
        assert_eq!(status_of(&results, &on_path), SourceStatus::SkippedLoop);
        assert_eq!(status_of(&results, &other), SourceStatus::Answered);

        let spent = FederationContext {
            ttl: 0,
            path: Vec::new(),
        };
        let results = fan_out(&engine(), &sources, "http://self.example", &spent).await;
        assert!(
            results
                .iter()
                .all(|(_, outcome)| outcome.status() == SourceStatus::SkippedLoop)
        );
    }

    #[tokio::test]
    async fn a_response_over_the_size_limit_counts_as_failed() {
        let big = source(&spawn_fixed_response(ONE_ROW).await);
        let engine = engine_with(FederationLimits {
            max_response_bytes: 10,
            ..limits()
        });

        let results = fan_out(
            &engine,
            std::slice::from_ref(&big),
            "http://self.example",
            &fresh_context(),
        )
        .await;

        assert_eq!(status_of(&results, &big), SourceStatus::Failed);
    }

    #[tokio::test]
    async fn concurrency_is_bounded_by_the_configured_limit() {
        let delay = Duration::from_millis(300);
        let sources: Vec<FdpSource> = vec![
            source(&spawn_delayed(delay, ONE_ROW).await),
            source(&spawn_delayed(delay, ONE_ROW).await),
            source(&spawn_delayed(delay, ONE_ROW).await),
        ];
        let engine = engine_with(FederationLimits {
            max_concurrency: 1,
            ..limits()
        });

        let started = std::time::Instant::now();
        let results = fan_out(&engine, &sources, "http://self.example", &fresh_context()).await;

        assert!(
            results
                .iter()
                .all(|(_, outcome)| outcome.status() == SourceStatus::Answered)
        );
        assert!(
            started.elapsed() >= delay * 3,
            "with one slot the three delayed sources must run one after another"
        );
    }

    #[tokio::test]
    async fn a_probe_reports_each_source_by_id() {
        let up = source(&spawn_fixed_response(ONE_ROW).await);
        let down = source("http://127.0.0.1:1");
        let slow = source(&spawn_delayed(Duration::from_secs(3), ONE_ROW).await);
        let engine = engine_with(FederationLimits {
            request_timeout: Duration::from_millis(200),
            ..limits()
        });

        let results = engine
            .probe(
                &[up.clone(), down.clone(), slow.clone()],
                "http://self.example",
            )
            .await;

        let status = |id| {
            results
                .iter()
                .find(|(candidate, _)| *candidate == id)
                .map(|(_, s)| *s)
        };
        assert_eq!(status(up.id), Some(SourceStatus::Answered));
        assert_eq!(status(down.id), Some(SourceStatus::Failed));
        assert_eq!(status(slow.id), Some(SourceStatus::TimedOut));
    }
}
