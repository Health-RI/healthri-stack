//! The fan-out engine: sends one request per connected source, at the same time and within
//! limits, and reports how each source fared.
//!
//! Deliberately knows nothing of what is being asked. A caller builds each source's request (a
//! SPARQL query for a Metadata Point, a structured search for a nested catalog) and merges the
//! answers; this only does the concurrent fetching, the size and time limits, and the cycle
//! prevention that keeps catalogs registered with each other from recursing for ever (see
//! [`FederationContext`]).

use std::sync::Arc;
use std::time::Duration;

use axum::http::HeaderMap;
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::sources::{MetadataPointSource, SourceKind};

/// Carries how many hops a federated query has left, and which nodes it has already passed
/// through, entirely as HTTP headers between `federated-catalog-server` instances — a private protocol
/// extension invisible to (and harmlessly ignorable by) any plain leaf Metadata Point, which never forwards
/// a query anywhere and so never needs to understand these.
const FEDERATION_TTL_HEADER: &str = "x-gdi-federation-ttl";
const FEDERATION_PATH_HEADER: &str = "x-gdi-federation-path";

pub const MEDIA_TYPE_SPARQL_QUERY: &str = "application/sparql-query";
pub const MEDIA_TYPE_SPARQL_RESULTS_JSON: &str = "application/sparql-results+json";
pub const MEDIA_TYPE_TURTLE: &str = "text/turtle";
pub const MEDIA_TYPE_JSON: &str = "application/json";

/// The query a health check sends to a Metadata Point: valid SPARQL that any endpoint can answer
/// without touching data.
const PROBE_QUERY: &str = "ASK {}";
/// What a health check sends to a nested catalog: an empty search, which the exhausted hop budget
/// (see [`FederationEngine::probe`]) keeps from reaching any further.
const PROBE_SEARCH: &str = "{}";

#[derive(Debug, thiserror::Error)]
pub enum FederationError {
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

    /// Whether this is a fresh request (no node on its path yet), as opposed to one forwarded by
    /// another catalog: only a fresh one is worth caching, since a forwarded one is shaped by
    /// where in the chain it is.
    #[must_use]
    pub const fn is_top_of_chain(&self) -> bool {
        self.path.is_empty()
    }

    /// Whether this node must not fan out for this request: the hop budget is spent, or this
    /// node is already on the path, so the request has been round a loop.
    #[must_use]
    pub fn is_exhausted(&self, self_base_url: &str) -> bool {
        self.ttl == 0 || self.contains(self_base_url)
    }
}

/// How one source fared in a fan-out, as reported to the caller of a search.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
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
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SourceReport {
    id: Uuid,
    label: String,
    status: SourceStatus,
    /// For a nested catalog, how its own sources fared; empty for a Metadata Point.
    #[schema(no_recursion)]
    children: Vec<Self>,
}

impl SourceReport {
    #[must_use]
    pub fn new(source: &MetadataPointSource, status: SourceStatus) -> Self {
        Self {
            id: source.id,
            label: source.label.clone(),
            status,
            children: Vec::new(),
        }
    }

    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }

    #[must_use]
    pub fn children(&self) -> &[Self] {
        &self.children
    }

    /// The same report, with how the source's own sources fared.
    #[must_use]
    pub fn with_children(mut self, children: Vec<Self>) -> Self {
        self.children = children;
        self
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
    pub fn sorted(outcomes: &[(MetadataPointSource, SourceOutcome)]) -> Vec<Self> {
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
    limits: FederationLimits,
    concurrency: Arc<Semaphore>,
}

impl FederationEngine {
    /// # Errors
    ///
    /// Returns [`FederationError::ClientBuildFailed`] if the underlying HTTP client fails to
    /// build.
    pub fn new(limits: FederationLimits) -> Result<Self, FederationError> {
        let client = reqwest::Client::builder()
            .build()
            .map_err(|error| FederationError::ClientBuildFailed(error.to_string()))?;
        Ok(Self {
            client,
            concurrency: Arc::new(Semaphore::new(limits.max_concurrency)),
            limits,
        })
    }

    /// Sends each source the request `build` makes for it, at the same time (at most
    /// `limits.max_concurrency` at once), and returns every source in `sources` exactly once, in
    /// completion order, with what it answered. A source is skipped, not asked, when this node's
    /// hop budget is spent or this node or that source is already on the request's path; when
    /// `build` returns `None` the source counts as failed.
    pub async fn fan_out_per_source(
        &self,
        sources: &[MetadataPointSource],
        self_base_url: &str,
        context: &FederationContext,
        build: impl Fn(&MetadataPointSource) -> Option<OutboundRequest>,
    ) -> Vec<(MetadataPointSource, SourceOutcome)> {
        // Cycle prevention: this node is already in the chain, or the hop budget is spent —
        // contribute nothing further rather than fanning out again.
        if context.is_exhausted(self_base_url) {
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
            let Some(outbound) = build(source) else {
                results.push((source.clone(), SourceOutcome::Failed));
                continue;
            };
            self.spawn_fetch(
                &mut join_set,
                SourceRequest {
                    source: source.clone(),
                    outbound,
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

    /// Checks whether each source answers, with a request that is cheap for it: a trivial `ASK`
    /// for a Metadata Point, an empty search for a nested catalog. The nested catalog is sent an
    /// exhausted hop budget, so it answers for itself and doesn't probe its own sources. Subject
    /// to the same concurrency limit as a search. Returns each source's id with how it fared, in
    /// completion order.
    pub async fn probe(
        &self,
        sources: &[MetadataPointSource],
        self_base_url: &str,
    ) -> Vec<(Uuid, SourceStatus)> {
        let mut join_set = JoinSet::new();
        for source in sources {
            let outbound = match source.kind {
                SourceKind::MetadataPoint => OutboundRequest::sparql(PROBE_QUERY.to_owned()),
                SourceKind::FederatedCatalog => {
                    OutboundRequest::catalog(CatalogOperation::Search, PROBE_SEARCH.to_owned())
                }
            };
            self.spawn_fetch(
                &mut join_set,
                SourceRequest {
                    source: source.clone(),
                    outbound,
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
        join_set: &mut JoinSet<(MetadataPointSource, SourceOutcome)>,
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

/// What one catalog asks another that has it as a source.
///
/// A catalog source is registered with the URL of its search (`.../api/federation/search`); every
/// operation is served next to it, at its own last path segment, so one registered URL reaches
/// them all.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CatalogOperation {
    Search,
    Fields,
    FacetValues,
}

impl CatalogOperation {
    /// The operation's last path segment, which both the routes and the requests use.
    #[must_use]
    pub const fn segment(self) -> &'static str {
        match self {
            Self::Search => "search",
            Self::Fields => "fields",
            Self::FacetValues => "facet-values",
        }
    }

    /// Where to send this operation, given the URL the catalog is registered with: that URL with
    /// its last path segment replaced. `None` if the registered URL isn't a valid URL.
    fn url(self, endpoint_url: &str) -> Option<url::Url> {
        url::Url::parse(endpoint_url)
            .ok()?
            .join(self.segment())
            .ok()
    }
}

/// What to send one source: a body, and what to tell it about that body and the answer wanted.
#[derive(Debug, Clone)]
pub struct OutboundRequest {
    content_type: &'static str,
    accept: &'static str,
    body: String,
    /// For a nested catalog, which of its operations this is; a Metadata Point has only the one
    /// endpoint it is registered with.
    operation: Option<CatalogOperation>,
}

impl OutboundRequest {
    /// A SPARQL query for a Metadata Point, answered as SPARQL results in JSON.
    #[must_use]
    pub const fn sparql(query: String) -> Self {
        Self {
            content_type: MEDIA_TYPE_SPARQL_QUERY,
            accept: MEDIA_TYPE_SPARQL_RESULTS_JSON,
            body: query,
            operation: None,
        }
    }

    /// A SPARQL query whose answer is RDF, as Turtle.
    #[must_use]
    pub const fn sparql_for_turtle(query: String) -> Self {
        Self {
            content_type: MEDIA_TYPE_SPARQL_QUERY,
            accept: MEDIA_TYPE_TURTLE,
            body: query,
            operation: None,
        }
    }

    /// One of a nested catalog's operations, with a JSON body, answered as JSON.
    #[must_use]
    pub const fn catalog(operation: CatalogOperation, body: String) -> Self {
        Self {
            content_type: MEDIA_TYPE_JSON,
            accept: MEDIA_TYPE_JSON,
            body,
            operation: Some(operation),
        }
    }
}

/// Everything one outbound request to a source needs.
struct SourceRequest {
    source: MetadataPointSource,
    outbound: OutboundRequest,
    limits: FederationLimits,
    outbound_ttl: u32,
    outbound_path: String,
}

async fn fetch_source(client: &reqwest::Client, request: SourceRequest) -> SourceOutcome {
    let SourceRequest {
        source,
        outbound,
        limits,
        outbound_ttl,
        outbound_path,
    } = request;
    let url = match outbound.operation {
        None => url::Url::parse(&source.endpoint_url).ok(),
        Some(operation) => operation.url(&source.endpoint_url),
    };
    let Some(url) = url else {
        tracing::warn!(source = %source.label, "federated source has an unusable endpoint URL");
        return SourceOutcome::Failed;
    };
    let response = client
        .post(url)
        .timeout(limits.request_timeout)
        .header(CONTENT_TYPE, outbound.content_type)
        .header(ACCEPT, outbound.accept)
        .header(FEDERATION_TTL_HEADER, outbound_ttl.to_string())
        .header(FEDERATION_PATH_HEADER, outbound_path)
        .body(outbound.body)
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
    source: &MetadataPointSource,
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

/// Proves the fan-out end to end over real loopback HTTP calls to in-process fake sources,
/// rather than only at the unit level: the whole point of the cycle prevention is to bound what
/// happens *across the wire* between `federated-catalog-server` instances.
#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used, clippy::panic)]
mod tests {
    use super::{
        CatalogOperation, FederationContext, FederationEngine, FederationLimits,
        MetadataPointSource, OutboundRequest, SourceKind, SourceOutcome, SourceStatus,
    };
    use axum::body::Body;
    use axum::http::HeaderMap;
    use axum::http::header::CONTENT_TYPE;
    use axum::response::Response;
    use axum::routing::post;
    use chrono::Utc;
    use std::time::Duration;
    use uuid::Uuid;

    const ONE_ROW: &str = r#"{"head":{"vars":["name"]},"results":{"bindings":[{"name":{"type":"literal","value":"Alice"}}]}}"#;

    fn source(base_url: &str) -> MetadataPointSource {
        MetadataPointSource {
            id: Uuid::new_v4(),
            label: base_url.to_owned(),
            kind: SourceKind::MetadataPoint,
            base_url: base_url.to_owned(),
            endpoint_url: format!("{base_url}/sparql"),
            active: true,
            last_health_check_at: None,
            last_health_status: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    /// Serves `/sparql` on a loopback port with `handler`, and returns its base URL.
    async fn spawn(handler: axum::routing::MethodRouter) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("local addr");
        let app = axum::Router::new().route("/sparql", handler);
        tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve");
        });
        format!("http://{addr}")
    }

    fn json_response(body: String) -> Response {
        Response::builder()
            .header(CONTENT_TYPE, "application/sparql-results+json")
            .body(Body::from(body))
            .expect("build response")
    }

    /// A fake source that always answers with `body`.
    async fn spawn_fixed_response(body: &'static str) -> String {
        spawn(post(move || async move { json_response(body.to_owned()) })).await
    }

    /// A fake source that waits `delay` before answering with `body`.
    async fn spawn_delayed(delay: Duration, body: &'static str) -> String {
        spawn(post(move || async move {
            tokio::time::sleep(delay).await;
            json_response(body.to_owned())
        }))
        .await
    }

    /// A fake source that echoes the `X-Gdi-Federation-Ttl`/`-Path` headers it received back as
    /// its answer, so a test can assert on exactly what the engine sent onward.
    async fn spawn_header_echo() -> String {
        spawn(post(|headers: HeaderMap| async move {
            let header = |name: &str| {
                headers
                    .get(name)
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or_default()
                    .to_owned()
            };
            json_response(format!(
                "{}|{}",
                header(super::FEDERATION_TTL_HEADER),
                header(super::FEDERATION_PATH_HEADER)
            ))
        }))
        .await
    }

    fn limits() -> FederationLimits {
        FederationLimits {
            request_timeout: Duration::from_secs(5),
            max_concurrency: 8,
            max_response_bytes: 1024 * 1024,
        }
    }

    fn engine_with(limits: FederationLimits) -> FederationEngine {
        FederationEngine::new(limits).expect("build engine")
    }

    fn engine() -> FederationEngine {
        engine_with(limits())
    }

    fn fresh_context() -> FederationContext {
        FederationContext::from_headers(&HeaderMap::new(), 6)
    }

    async fn fan_out(
        engine: &FederationEngine,
        sources: &[MetadataPointSource],
        self_base_url: &str,
        context: &FederationContext,
    ) -> Vec<(MetadataPointSource, SourceOutcome)> {
        engine
            .fan_out_per_source(sources, self_base_url, context, |_| {
                Some(OutboundRequest::sparql(
                    "SELECT * WHERE { ?s ?p ?o }".to_owned(),
                ))
            })
            .await
    }

    fn status_of(
        results: &[(MetadataPointSource, SourceOutcome)],
        source: &MetadataPointSource,
    ) -> SourceStatus {
        results
            .iter()
            .find(|(candidate, _)| candidate.id == source.id)
            .expect("source reported")
            .1
            .status()
    }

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
    async fn a_source_that_cannot_be_given_a_request_counts_as_failed() {
        let answering = source(&spawn_fixed_response(ONE_ROW).await);

        let results = engine()
            .fan_out_per_source(
                std::slice::from_ref(&answering),
                "http://self.example",
                &fresh_context(),
                |_| None,
            )
            .await;

        assert_eq!(status_of(&results, &answering), SourceStatus::Failed);
    }

    #[tokio::test]
    async fn reports_loop_skips_per_source_and_for_an_exhausted_hop_budget() {
        let on_path = source(&spawn_fixed_response(ONE_ROW).await);
        let other = source(&spawn_fixed_response(ONE_ROW).await);
        let sources = [on_path.clone(), other.clone()];

        // The same query already went through `on_path`: the direct fix for mutual registration.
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
    async fn this_node_already_on_the_path_stops_any_fan_out() {
        let alice = source(&spawn_fixed_response(ONE_ROW).await);
        let self_base_url = "http://self.example";
        let context = FederationContext {
            ttl: 6,
            path: vec![self_base_url.to_owned()],
        };

        assert!(context.is_exhausted(self_base_url));
        let results = fan_out(
            &engine(),
            std::slice::from_ref(&alice),
            self_base_url,
            &context,
        )
        .await;

        assert_eq!(status_of(&results, &alice), SourceStatus::SkippedLoop);
    }

    #[tokio::test]
    async fn propagates_decremented_ttl_and_extended_path_to_reachable_sources() {
        let echo = source(&spawn_header_echo().await);
        let context = FederationContext {
            ttl: 6,
            path: vec!["http://upstream.example".to_owned()],
        };

        let results = fan_out(&engine(), &[echo], "http://self.example", &context).await;

        let SourceOutcome::Answered(body) = &results[0].1 else {
            panic!("the echo source should answer");
        };
        assert_eq!(
            String::from_utf8_lossy(body),
            "5|http://upstream.example,http://self.example",
            "one hop spent, and this node added to the path"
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
        let sources: Vec<MetadataPointSource> = vec![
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

    #[test]
    fn a_catalogs_operations_are_served_next_to_the_search_it_is_registered_with() {
        let registered = "http://nested.example:8093/api/federation/search";
        let url = |operation: CatalogOperation| operation.url(registered).map(String::from);

        assert_eq!(url(CatalogOperation::Search).as_deref(), Some(registered));
        assert_eq!(
            url(CatalogOperation::Fields).as_deref(),
            Some("http://nested.example:8093/api/federation/fields")
        );
        assert_eq!(
            url(CatalogOperation::FacetValues).as_deref(),
            Some("http://nested.example:8093/api/federation/facet-values")
        );
        assert_eq!(CatalogOperation::Fields.url("not a url"), None);
    }

    /// A nested catalog is registered with its search URL; asking it for anything else must reach
    /// that operation, not its search.
    #[tokio::test]
    async fn a_request_to_a_nested_catalog_reaches_the_operation_asked_for() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("local addr");
        let app = axum::Router::new()
            .route("/api/federation/search", post(|| async { "search" }))
            .route("/api/federation/fields", post(|| async { "fields" }))
            .route(
                "/api/federation/facet-values",
                post(|| async { "facet-values" }),
            );
        tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve");
        });
        let mut nested = source(&format!("http://{addr}"));
        nested.kind = SourceKind::FederatedCatalog;
        nested.endpoint_url = format!("http://{addr}/api/federation/search");
        let engine = engine_with(limits());

        for operation in [
            CatalogOperation::Search,
            CatalogOperation::Fields,
            CatalogOperation::FacetValues,
        ] {
            let outcomes = engine
                .fan_out_per_source(
                    std::slice::from_ref(&nested),
                    "http://self.example",
                    &FederationContext::from_headers(&HeaderMap::new(), 3),
                    |_| Some(OutboundRequest::catalog(operation, "{}".to_owned())),
                )
                .await;

            let SourceOutcome::Answered(body) = &outcomes[0].1 else {
                panic!("{operation:?} was not answered");
            };
            assert_eq!(body.as_slice(), operation.segment().as_bytes());
        }
    }
}
