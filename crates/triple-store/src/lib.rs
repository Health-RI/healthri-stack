//! A persistent, queryable RDF index, isolated from any HTTP or relational-persistence
//! concerns.
//!
//! Wraps [`oxigraph`]'s on-disk `Store` behind our own types so callers only ever deal in
//! Turtle text, graph IRIs, and SPARQL query strings — never oxigraph's model types directly.
//! This store is a derived index, not a source of truth: everything in it is loaded from
//! documents that already live durably elsewhere (e.g. in Postgres), keyed by a graph IRI per
//! document, so it can always be rebuilt from scratch by reloading those documents.

use std::path::Path;

use oxigraph::io::{RdfFormat, RdfParser, RdfSerializer};
use oxigraph::model::{GraphName, NamedNode};
use oxigraph::sparql::results::{QueryResultsFormat, QueryResultsSerializer};
use oxigraph::sparql::{QueryResults, SparqlEvaluator};
use oxigraph::store::Store;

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
    #[error("query execution failed: {0}")]
    QueryFailed(String),
    #[error("triple store error: {0}")]
    Storage(String),
}

/// The result of a SPARQL query, already serialized in a standard wire format: SPARQL 1.1
/// Query Results JSON for `SELECT`/`ASK`, Turtle for `CONSTRUCT`/`DESCRIBE`.
#[derive(Debug)]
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

    /// # Errors
    ///
    /// Returns [`TripleStoreError::Storage`] if the store can't be read.
    pub fn is_empty(&self) -> Result<bool, TripleStoreError> {
        self.store
            .is_empty()
            .map_err(|error| TripleStoreError::Storage(error.to_string()))
    }

    /// Replaces the contents of the named graph `graph_iri` with the triples parsed from
    /// `turtle`.
    ///
    /// # Errors
    ///
    /// Returns [`TripleStoreError::InvalidGraphIri`] if `graph_iri` isn't a valid IRI,
    /// [`TripleStoreError::InvalidData`] if `turtle` doesn't parse, or
    /// [`TripleStoreError::Storage`] on an underlying storage failure.
    pub fn load_turtle(&self, graph_iri: &str, turtle: &str) -> Result<(), TripleStoreError> {
        let graph_name = graph_name(graph_iri)?;
        self.clear_graph(graph_iri)?;
        let parser = RdfParser::from_format(RdfFormat::Turtle).with_default_graph(graph_name);
        self.store
            .load_from_slice(parser, turtle)
            .map_err(|error| TripleStoreError::InvalidData(error.to_string()))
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
    /// # Errors
    ///
    /// Returns [`TripleStoreError::InvalidQuery`] if `sparql` doesn't parse as a SPARQL query, or
    /// [`TripleStoreError::QueryFailed`] if evaluating or serializing it fails.
    pub fn query(&self, sparql: &str) -> Result<QueryOutcome, TripleStoreError> {
        let mut prepared = SparqlEvaluator::new()
            .parse_query(sparql)
            .map_err(|error| TripleStoreError::InvalidQuery(error.to_string()))?;
        prepared.dataset_mut().set_default_graph_as_union();

        let results = prepared
            .on_store(&self.store)
            .execute()
            .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;

        match results {
            QueryResults::Solutions(solutions) => serialize_solutions(solutions),
            QueryResults::Boolean(value) => serialize_boolean(value),
            QueryResults::Graph(triples) => serialize_graph(triples),
        }
    }
}

fn graph_name(graph_iri: &str) -> Result<GraphName, TripleStoreError> {
    Ok(NamedNode::new(graph_iri)
        .map_err(|error| TripleStoreError::InvalidGraphIri(error.to_string()))?
        .into())
}

fn serialize_solutions(
    solutions: oxigraph::sparql::QuerySolutionIter<'_>,
) -> Result<QueryOutcome, TripleStoreError> {
    let variables = solutions.variables().to_vec();
    let serializer = QueryResultsSerializer::from_format(QueryResultsFormat::Json);
    let mut writer = serializer
        .serialize_solutions_to_writer(Vec::new(), variables)
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    for solution in solutions {
        let solution =
            solution.map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
        writer
            .serialize(&solution)
            .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    }
    let body = writer
        .finish()
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: "application/sparql-results+json",
        body,
    })
}

fn serialize_boolean(value: bool) -> Result<QueryOutcome, TripleStoreError> {
    let serializer = QueryResultsSerializer::from_format(QueryResultsFormat::Json);
    let body = serializer
        .serialize_boolean_to_writer(Vec::new(), value)
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: "application/sparql-results+json",
        body,
    })
}

fn serialize_graph(
    triples: oxigraph::sparql::QueryTripleIter<'_>,
) -> Result<QueryOutcome, TripleStoreError> {
    let mut writer = RdfSerializer::from_format(RdfFormat::Turtle).for_writer(Vec::new());
    for triple in triples {
        let triple = triple.map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
        writer
            .serialize_triple(&triple)
            .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    }
    let body = writer
        .finish()
        .map_err(|error| TripleStoreError::QueryFailed(error.to_string()))?;
    Ok(QueryOutcome {
        content_type: "text/turtle",
        body,
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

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
            .query("SELECT ?name WHERE { ?s <http://example.org/name> ?name }")
            .expect("query succeeds");

        assert_eq!(outcome.content_type, "application/sparql-results+json");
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
            .query("SELECT ?name WHERE { ?s <http://example.org/name> ?name }")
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
    fn rejects_sparql_update_as_an_invalid_query() {
        let (store, _dir) = temp_store();
        let result = store.query("DELETE WHERE { ?s ?p ?o }");
        assert!(matches!(result, Err(TripleStoreError::InvalidQuery(_))));
    }
}
