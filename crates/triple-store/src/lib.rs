//! A persistent, queryable RDF index, isolated from any HTTP or relational-persistence
//! concerns.
//!
//! Wraps [`oxigraph`]'s on-disk `Store` behind our own types so callers only ever deal in
//! Turtle text, graph IRIs, and SPARQL query strings — never oxigraph's model types directly.
//! This store is a derived index, not a source of truth: everything in it is loaded from
//! documents that already live durably elsewhere (e.g. in Postgres), keyed by a graph IRI per
//! document, so it can always be rebuilt from scratch by reloading those documents.

mod query_policy;

use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

use oxigraph::io::{RdfFormat, RdfParser, RdfSerializer};
use oxigraph::model::{GraphName, NamedNode};
use oxigraph::sparql::results::{QueryResultsFormat, QueryResultsSerializer};
use oxigraph::sparql::{CancellationToken, QueryResults, SparqlEvaluator};
use oxigraph::store::Store;
use spargebra::SparqlParser;

pub use query_policy::QueryRefusal;
use query_policy::RefuseServices;

#[derive(Debug, thiserror::Error)]
pub enum TripleStoreError {
    #[error("failed to open triple store: {0}")]
    Open(String),
    #[error("invalid graph IRI: {0}")]
    InvalidGraphIri(String),
    #[error("invalid RDF data: {0}")]
    InvalidData(String),
    #[error("invalid SPARQL query: {0}")]
    InvalidQuery(String),
    /// The query parses but asks for something this store does not do (see [`QueryRefusal`]).
    #[error(transparent)]
    Refused(#[from] QueryRefusal),
    #[error("query execution failed: {0}")]
    QueryFailed(String),
    /// The query ran for longer than [`QueryLimits::timeout`] and was stopped.
    #[error("the query took longer than {} seconds and was stopped; make it more selective", .0.as_secs())]
    TimedOut(Duration),
    /// The query's answer has more rows (or triples) than [`QueryLimits::max_results`].
    #[error(
        "the answer has more than {0} results; narrow the query or page it with LIMIT and OFFSET"
    )]
    TooManyResults(usize),
    /// Nothing the caller accepts is a format this query's answer can be written in.
    #[error("the answer cannot be written in any of the requested media types")]
    NotAcceptable,
    #[error("triple store error: {0}")]
    Storage(String),
}

/// What one query may cost, so that a single request cannot take the server down.
#[derive(Debug, Clone, Copy)]
pub struct QueryLimits {
    /// How long a query may run, answer included, before it is stopped.
    pub timeout: Duration,
    /// How many rows (`SELECT`) or triples (`CONSTRUCT`, `DESCRIBE`) an answer may hold.
    pub max_results: usize,
}

/// The result of a SPARQL query, already serialized in a standard wire format.
///
/// A SPARQL Query Results format for `SELECT`/`ASK`, an RDF format for `CONSTRUCT`/`DESCRIBE` —
/// chosen per [`TripleStore::query`]'s `accepted_media_types`.
#[derive(Debug, Clone)]
pub struct QueryOutcome {
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

/// A persistent, on-disk RDF store supporting SPARQL queries across everything loaded into it.
pub struct TripleStore {
    store: Store,
}

// oxigraph's `Store` doesn't implement `Debug`, so this is written by hand rather than derived.
impl std::fmt::Debug for TripleStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TripleStore").finish_non_exhaustive()
    }
}

impl TripleStore {
    /// # Errors
    ///
    /// Returns [`TripleStoreError::Open`] if the on-disk store at `path` can't be opened or
    /// created.
    pub fn open(path: &Path) -> Result<Self, TripleStoreError> {
        let store = Store::open(path).map_err(|error| TripleStoreError::Open(error.to_string()))?;
        Ok(Self { store })
    }

    /// Opens a store that lives only in memory, never touching disk. For ephemeral use — e.g.
    /// materializing a merged Turtle document just long enough to run one query against it —
    /// where a durable, reopenable store would be pure overhead.
    ///
    /// # Errors
    ///
    /// Returns [`TripleStoreError::Open`] if the in-memory store can't be created.
    pub fn open_in_memory() -> Result<Self, TripleStoreError> {
        let store = Store::new().map_err(|error| TripleStoreError::Open(error.to_string()))?;
        Ok(Self { store })
    }

    /// # Errors
    ///
    /// Returns [`TripleStoreError::Storage`] if the store can't be read.
    pub fn is_empty(&self) -> Result<bool, TripleStoreError> {
        self.store
            .is_empty()
            .map_err(|error| TripleStoreError::Storage(error.to_string()))
    }

    /// Replaces the contents of the named graph `graph_iri` with the triples parsed from
    /// `turtle`, atomically: the clear and the load happen inside a single oxigraph transaction,
    /// so a failure partway through (e.g. a storage I/O error mid-load) leaves the graph exactly
    /// as it was before this call, never emptied-but-not-yet-refilled.
    ///
    /// # Errors
    ///
    /// Returns [`TripleStoreError::InvalidGraphIri`] if `graph_iri` isn't a valid IRI,
    /// [`TripleStoreError::InvalidData`] if `turtle` doesn't parse, or
    /// [`TripleStoreError::Storage`] on an underlying storage failure.
    pub fn load_turtle(&self, graph_iri: &str, turtle: &str) -> Result<(), TripleStoreError> {
        let graph_name = graph_name(graph_iri)?;
        let mut transaction = self
            .store
            .start_transaction()
            .map_err(|error| TripleStoreError::Storage(error.to_string()))?;
        transaction
            .clear_graph(&graph_name)
            .map_err(|error| TripleStoreError::Storage(error.to_string()))?;
        let parser = RdfParser::from_format(RdfFormat::Turtle).with_default_graph(graph_name);
        transaction
            .load_from_slice(parser, turtle)
            .map_err(|error| TripleStoreError::InvalidData(error.to_string()))?;
        transaction
            .commit()
            .map_err(|error| TripleStoreError::Storage(error.to_string()))
    }

    /// # Errors
    ///
    /// Returns [`TripleStoreError::InvalidGraphIri`] if `graph_iri` isn't a valid IRI, or
    /// [`TripleStoreError::Storage`] on an underlying storage failure.
    pub fn clear_graph(&self, graph_iri: &str) -> Result<(), TripleStoreError> {
        let graph_name = graph_name(graph_iri)?;
        self.store
            .clear_graph(&graph_name)
            .map_err(|error| TripleStoreError::Storage(error.to_string()))
    }

    /// Runs a read-only SPARQL query (`SELECT`, `ASK`, `CONSTRUCT`, or `DESCRIBE`) against the
    /// union of every graph in the store. SPARQL Update strings are rejected as invalid queries
    /// rather than executed, since all writes to this store go through [`TripleStore::load_turtle`].
    ///
    /// `accepted_media_types` is an ordered list of media types the caller would accept for the
    /// response (e.g. from an HTTP `Accept` header, already split on `,`), most preferred first;
    /// `*/*` accepts whatever the query's kind defaults to. The first one recognized as a result
    /// format applicable to the query's actual kind wins: a `SPARQL Query Results` format
    /// (JSON/XML/CSV/TSV) for `SELECT`/`ASK`, or an RDF format (Turtle/N-Triples/RDF-XML/JSON-LD/...)
    /// for `CONSTRUCT`/`DESCRIBE`. An empty list or `*/*` means SPARQL Query Results JSON or Turtle
    /// respectively. This is a simple first-match preference order, not full RFC 9110
    /// quality-value negotiation.
    ///
    /// The query is stopped after `limits.timeout`, and refused once its answer passes
    /// `limits.max_results`. The evaluator can only be interrupted while it reads from the store
    /// or while the answer is written out, so a query that spends its time inside one step (an
    /// `ORDER BY` over a very large intermediate result) runs that step to its end first.
    ///
    /// The query is checked before it runs: one with a `SERVICE` clause, which would have the server
    /// send requests elsewhere, or with `FROM`/`FROM NAMED`, which the union above would silently
    /// ignore, is refused (see [`QueryRefusal`]). The evaluator has no way to make an outbound
    /// request either: its service handler refuses every `SERVICE` in place of an HTTP client.
    ///
    /// # Errors
    ///
    /// Returns [`TripleStoreError::InvalidQuery`] if `sparql` doesn't parse as a SPARQL query,
    /// [`TripleStoreError::Refused`] if it asks for a federated query or a dataset of its own,
    /// [`TripleStoreError::NotAcceptable`] if the answer can't be written in any accepted media
    /// type, [`TripleStoreError::TimedOut`] or [`TripleStoreError::TooManyResults`] if it exceeds
    /// `limits`, or [`TripleStoreError::QueryFailed`] if evaluating or serializing it fails.
    pub fn query(
        &self,
        sparql: &str,
        accepted_media_types: &[&str],
        limits: QueryLimits,
    ) -> Result<QueryOutcome, TripleStoreError> {
        let token = CancellationToken::new();
        let _watchdog = Watchdog::start(&token, limits.timeout);
        let failed = |error: &dyn std::fmt::Display| {
            if token.is_cancelled() {
                TripleStoreError::TimedOut(limits.timeout)
            } else {
                TripleStoreError::QueryFailed(error.to_string())
            }
        };

        let parsed = SparqlParser::new()
            .parse_query(sparql)
            .map_err(|error| TripleStoreError::InvalidQuery(error.to_string()))?;
        if let Some(refusal) = query_policy::refusal(&parsed) {
            return Err(refusal.into());
        }
        let mut prepared = evaluator(&token).for_query(parsed);
        prepared.dataset_mut().set_default_graph_as_union();

        let results = prepared
            .on_store(&self.store)
            .execute()
            .map_err(|error| failed(&error))?;

        match results {
            QueryResults::Solutions(solutions) => serialize_solutions(
                solutions,
                results_format(accepted_media_types)?,
                limits.max_results,
                &failed,
            ),
            QueryResults::Boolean(value) => {
                serialize_boolean(value, results_format(accepted_media_types)?)
            }
            QueryResults::Graph(triples) => serialize_graph(
                triples,
                graph_format(accepted_media_types)?,
                limits.max_results,
                &failed,
            ),
        }
    }
}

/// The evaluator every query runs on: stopped by `token`, and with a service handler that refuses
/// every `SERVICE` in place of oxigraph's HTTP client, so no query can make an outbound request.
fn evaluator(token: &CancellationToken) -> SparqlEvaluator {
    SparqlEvaluator::new()
        .with_cancellation_token(token.clone())
        .with_default_service_handler(RefuseServices)
}

/// Fails with [`TripleStoreError::TimedOut`] once the query's time is up. The evaluator itself
/// only notices when it reads from the store, and a join that streams answers it already holds
/// never does, so the loops that write the answer out ask as well.
fn check_time(
    failed: &dyn Fn(&dyn std::fmt::Display) -> TripleStoreError,
) -> Result<(), TripleStoreError> {
    match failed(&"") {
        error @ TripleStoreError::TimedOut(_) => Err(error),
        _ => Ok(()),
    }
}

/// Cancels a query once its time is up. Dropping it, which is what finishing the query does,
/// stops the timer, so no thread outlives its query.
struct Watchdog {
    _finished: mpsc::Sender<()>,
}

impl Watchdog {
    fn start(token: &CancellationToken, timeout: Duration) -> Self {
        let (finished, wait) = mpsc::channel::<()>();
        let token = token.clone();
        std::thread::spawn(move || {
            // Only running out the clock cancels; a disconnect means the query is already done.
            if wait.recv_timeout(timeout) == Err(mpsc::RecvTimeoutError::Timeout) {
                token.cancel();
            }
        });
        Self {
            _finished: finished,
        }
    }
}

/// The wildcard that leaves the choice of format to the server.
const ANY_MEDIA_TYPE: &str = "*/*";

/// The first accepted media type `from_media_type` recognizes, `default` when none is asked for or
/// anything is accepted, and [`TripleStoreError::NotAcceptable`] when media types are asked for but
/// none of them fits.
fn negotiated<T>(
    accepted_media_types: &[&str],
    from_media_type: impl Fn(&str) -> Option<T>,
    default: T,
) -> Result<T, TripleStoreError> {
    if accepted_media_types.is_empty() {
        return Ok(default);
    }
    for media_type in accepted_media_types {
        if *media_type == ANY_MEDIA_TYPE {
            return Ok(default);
        }
        if let Some(format) = from_media_type(media_type) {
            return Ok(format);
        }
    }
    Err(TripleStoreError::NotAcceptable)
}

fn results_format(accepted_media_types: &[&str]) -> Result<QueryResultsFormat, TripleStoreError> {
    negotiated(
        accepted_media_types,
        QueryResultsFormat::from_media_type,
        QueryResultsFormat::Json,
    )
}

fn graph_format(accepted_media_types: &[&str]) -> Result<RdfFormat, TripleStoreError> {
    negotiated(
        accepted_media_types,
        RdfFormat::from_media_type,
        RdfFormat::Turtle,
    )
}

fn graph_name(graph_iri: &str) -> Result<GraphName, TripleStoreError> {
    Ok(NamedNode::new(graph_iri)
        .map_err(|error| TripleStoreError::InvalidGraphIri(error.to_string()))?
        .into())
}

fn serialize_solutions(
    solutions: oxigraph::sparql::QuerySolutionIter<'_>,
    format: QueryResultsFormat,
    max_results: usize,
    failed: &dyn Fn(&dyn std::fmt::Display) -> TripleStoreError,
) -> Result<QueryOutcome, TripleStoreError> {
    let variables = solutions.variables().to_vec();
    let serializer = QueryResultsSerializer::from_format(format);
    let mut writer = serializer
        .serialize_solutions_to_writer(Vec::new(), variables)
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    for (count, solution) in solutions.enumerate() {
        if count >= max_results {
            return Err(TripleStoreError::TooManyResults(max_results));
        }
        let solution = solution.map_err(|error| failed(&error))?;
        check_time(failed)?;
        writer
            .serialize(&solution)
            .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    }
    let body = writer
        .finish()
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: format.media_type(),
        body,
    })
}

fn serialize_boolean(
    value: bool,
    format: QueryResultsFormat,
) -> Result<QueryOutcome, TripleStoreError> {
    let serializer = QueryResultsSerializer::from_format(format);
    let body = serializer
        .serialize_boolean_to_writer(Vec::new(), value)
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: format.media_type(),
        body,
    })
}

fn serialize_graph(
    triples: oxigraph::sparql::QueryTripleIter<'_>,
    format: RdfFormat,
    max_results: usize,
    failed: &dyn Fn(&dyn std::fmt::Display) -> TripleStoreError,
) -> Result<QueryOutcome, TripleStoreError> {
    let mut writer = RdfSerializer::from_format(format).for_writer(Vec::new());
    for (count, triple) in triples.enumerate() {
        if count >= max_results {
            return Err(TripleStoreError::TooManyResults(max_results));
        }
        let triple = triple.map_err(|error| failed(&error))?;
        check_time(failed)?;
        writer
            .serialize_triple(&triple)
            .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    }
    let body = writer
        .finish()
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: format.media_type(),
        body,
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const LIMITS: QueryLimits = QueryLimits {
        timeout: Duration::from_secs(30),
        max_results: 1000,
    };

    fn temp_store() -> (TripleStore, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("create temp dir");
        let store = TripleStore::open(dir.path()).expect("open store");
        (store, dir)
    }

    #[test]
    fn queries_loaded_triples() {
        let (store, _dir) = temp_store();
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");

        let outcome = store
            .query(
                "SELECT ?name WHERE { ?s <http://example.org/name> ?name }",
                &[],
                LIMITS,
            )
            .expect("query succeeds");

        assert_eq!(outcome.content_type, "application/sparql-results+json");
        let body = String::from_utf8(outcome.body).expect("valid utf8");
        assert!(body.contains("Alice"));
    }

    #[test]
    fn honors_accepted_media_type_for_solutions() {
        let (store, _dir) = temp_store();
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");

        let outcome = store
            .query(
                "SELECT ?name WHERE { ?s <http://example.org/name> ?name }",
                &["text/csv"],
                LIMITS,
            )
            .expect("query succeeds");

        assert_eq!(outcome.content_type, "text/csv; charset=utf-8");
        let body = String::from_utf8(outcome.body).expect("valid utf8");
        assert!(body.contains("Alice"));
    }

    #[test]
    fn falls_back_to_json_for_an_unrecognized_accept_value() {
        let (store, _dir) = temp_store();
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");

        let outcome = store
            .query(
                "SELECT ?name WHERE { ?s <http://example.org/name> ?name }",
                &["application/x-nonsense", "text/csv"],
                LIMITS,
            )
            .expect("query succeeds");

        // The first accepted value isn't a recognized results format, so the next one in
        // preference order (CSV) is used rather than falling all the way back to JSON.
        assert_eq!(outcome.content_type, "text/csv; charset=utf-8");
    }

    #[test]
    fn honors_accepted_media_type_for_graph_results() {
        let (store, _dir) = temp_store();
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");

        let outcome = store
            .query(
                "CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }",
                &["application/n-triples"],
                LIMITS,
            )
            .expect("query succeeds");

        assert_eq!(outcome.content_type, "application/n-triples");
        let body = String::from_utf8(outcome.body).expect("valid utf8");
        assert!(body.contains("Alice"));
    }

    #[test]
    fn queries_across_multiple_graphs() {
        let (store, _dir) = temp_store();
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");
        store
            .load_turtle(
                "http://example.org/graphs/bob",
                r#"@prefix ex: <http://example.org/> . ex:bob ex:name "Bob" ."#,
            )
            .expect("load turtle");

        let outcome = store
            .query(
                "SELECT ?name WHERE { ?s <http://example.org/name> ?name }",
                &[],
                LIMITS,
            )
            .expect("query succeeds");
        let body = String::from_utf8(outcome.body).expect("valid utf8");
        assert!(body.contains("Alice"));
        assert!(body.contains("Bob"));
    }

    #[test]
    fn clear_graph_removes_its_triples() {
        let (store, _dir) = temp_store();
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");
        store
            .clear_graph("http://example.org/graphs/alice")
            .expect("clear graph");

        assert!(store.is_empty().expect("check emptiness"));
    }

    #[test]
    fn open_in_memory_supports_load_and_query() {
        let store = TripleStore::open_in_memory().expect("open in-memory store");
        store
            .load_turtle(
                "http://example.org/graphs/alice",
                r#"@prefix ex: <http://example.org/> . ex:alice ex:name "Alice" ."#,
            )
            .expect("load turtle");

        let outcome = store
            .query(
                "SELECT ?name WHERE { ?s <http://example.org/name> ?name }",
                &[],
                LIMITS,
            )
            .expect("query succeeds");
        let body = String::from_utf8(outcome.body).expect("valid utf8");
        assert!(body.contains("Alice"));
    }

    #[test]
    fn rejects_sparql_update_as_an_invalid_query() {
        let (store, _dir) = temp_store();
        let result = store.query("DELETE WHERE { ?s ?p ?o }", &[], LIMITS);
        assert!(matches!(result, Err(TripleStoreError::InvalidQuery(_))));
    }

    fn load_people(store: &TripleStore, count: usize) {
        let turtle: String = (0..count)
            .map(|index| {
                format!("<http://example.org/p{index}> <http://example.org/n> \"{index}\" .\n")
            })
            .fold(String::new(), |all, line| all + &line);
        store
            .load_turtle("http://example.org/graphs/people", &turtle)
            .expect("load turtle");
    }

    #[test]
    fn an_answer_up_to_the_limit_is_given_and_one_past_it_is_refused() {
        let (store, _dir) = temp_store();
        load_people(&store, 4);
        let limits = |max_results| QueryLimits {
            max_results,
            ..LIMITS
        };

        assert!(
            store
                .query("SELECT ?s WHERE { ?s ?p ?o }", &[], limits(4))
                .is_ok()
        );
        assert!(matches!(
            store.query("SELECT ?s WHERE { ?s ?p ?o }", &[], limits(3)),
            Err(TripleStoreError::TooManyResults(3))
        ));
        assert!(matches!(
            store.query("CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }", &[], limits(3)),
            Err(TripleStoreError::TooManyResults(3))
        ));
    }

    #[test]
    fn a_query_that_runs_too_long_is_stopped() {
        let (store, _dir) = temp_store();
        load_people(&store, 300);
        let limits = QueryLimits {
            timeout: Duration::from_millis(50),
            max_results: usize::MAX,
        };

        // Three unrelated patterns: 300^3 answers, far more than fit in the time.
        let result = store.query(
            "SELECT * WHERE { ?a ?b ?c . ?d ?e ?f . ?g ?h ?i }",
            &[],
            limits,
        );

        assert!(
            matches!(result, Err(TripleStoreError::TimedOut(_))),
            "{result:?}"
        );
    }

    #[test]
    fn a_media_type_nothing_can_be_written_in_is_not_acceptable() {
        let (store, _dir) = temp_store();
        load_people(&store, 1);

        // Turtle cannot carry the rows of a SELECT.
        assert!(matches!(
            store.query("SELECT ?s WHERE { ?s ?p ?o }", &["text/turtle"], LIMITS),
            Err(TripleStoreError::NotAcceptable)
        ));
        // A wildcard leaves the choice to the server.
        let outcome = store
            .query(
                "SELECT ?s WHERE { ?s ?p ?o }",
                &["text/turtle", "*/*"],
                LIMITS,
            )
            .expect("any format will do");
        assert_eq!(outcome.content_type, "application/sparql-results+json");
    }

    #[test]
    fn a_federated_query_is_refused_before_it_runs() {
        let (store, _dir) = temp_store();
        load_people(&store, 1);
        for sparql in [
            "SELECT * WHERE { SERVICE <http://localhost:8080/realms/healthri> { ?s ?p ?o } }",
            "SELECT * WHERE { SERVICE SILENT <http://localhost:8080/realms/healthri> { ?s ?p ?o } }",
            "SELECT * WHERE { ?s ?p ?o FILTER NOT EXISTS { SERVICE <http://localhost:8080/> { ?s ?p ?o } } }",
        ] {
            assert!(
                matches!(
                    store.query(sparql, &[], LIMITS),
                    Err(TripleStoreError::Refused(QueryRefusal::FederatedQuery))
                ),
                "{sparql}"
            );
        }
    }

    #[test]
    fn a_dataset_clause_is_refused_rather_than_ignored() {
        let (store, _dir) = temp_store();
        load_people(&store, 1);
        assert!(matches!(
            store.query(
                "SELECT * FROM <http://example.org/graphs/people> WHERE { ?s ?p ?o }",
                &[],
                LIMITS
            ),
            Err(TripleStoreError::Refused(QueryRefusal::DatasetClause))
        ));
    }

    /// Defence in depth: even a `SERVICE` that got past the check before evaluation never reaches
    /// the network. The query goes to the evaluator `query` uses, aimed at a socket that is
    /// listening, and the socket is never connected to.
    #[test]
    fn the_evaluator_makes_no_outbound_request() {
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a local port");
        listener
            .set_nonblocking(true)
            .expect("make the listener non-blocking");
        let endpoint = format!(
            "http://{}/sparql",
            listener.local_addr().expect("the listener's address")
        );
        let (store, _dir) = temp_store();
        let sparql = format!("SELECT * WHERE {{ SERVICE <{endpoint}> {{ ?s ?p ?o }} }}");

        let result = evaluator(&CancellationToken::new())
            .parse_query(&sparql)
            .expect("the query parses")
            .on_store(&store.store)
            .execute()
            .and_then(|results| match results {
                QueryResults::Solutions(solutions) => {
                    solutions.collect::<Result<Vec<_>, _>>().map(|_| ())
                }
                _ => Ok(()),
            });

        let error = result.expect_err("the SERVICE is refused");
        assert!(
            error
                .to_string()
                .contains("federated queries (SERVICE) are not accepted"),
            "{error}"
        );
        assert!(
            listener.accept().is_err(),
            "nothing connected to the endpoint"
        );
    }
}
