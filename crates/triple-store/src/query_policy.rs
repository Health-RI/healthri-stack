//! What a query handed to [`crate::TripleStore::query`] may ask for, checked before it runs.
//!
//! The store answers anonymous callers, so a query must never make the server reach out to
//! anything else. A SPARQL 1.1 Federated Query `SERVICE` clause does exactly that: the evaluator
//! sends an HTTP request to whatever IRI the query names, which would let anyone use this server
//! to reach hosts only it can see (server-side request forgery). Such a query is refused here,
//! wherever in it the `SERVICE` sits, and [`RefuseServices`] stands behind that check: it replaces
//! oxigraph's HTTP client as the evaluator's service handler, so a `SERVICE` the check missed
//! still never leaves the process. Turning off oxigraph's `http-client` feature isn't possible
//! from here, since `shacl-validation`'s `rudof_rdf` turns it on and Cargo unifies features.
//!
//! `FROM` and `FROM NAMED` are refused too: every query runs over the union of all graphs, and
//! a dataset clause the store would silently ignore would answer a different question than the
//! one asked.

use oxigraph::model::NamedNode;
use oxigraph::sparql::{DefaultServiceHandler, QuerySolutionIter};
use oxiri::Iri;
use spargebra::Query;
use spargebra::algebra::{AggregateExpression, Expression, GraphPattern, OrderExpression};

/// Why a query is refused before it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum QueryRefusal {
    /// The query has a `SERVICE` clause (`SERVICE SILENT` included).
    #[error("federated queries (SERVICE) are not accepted")]
    FederatedQuery,
    /// The query has a `FROM` or `FROM NAMED` clause.
    #[error(
        "FROM and FROM NAMED are not supported: every query runs over all published graphs together"
    )]
    DatasetClause,
}

/// The first reason `query` may not run, or `None` when it may.
pub fn refusal(query: &Query) -> Option<QueryRefusal> {
    let (dataset, pattern) = match query {
        Query::Select {
            dataset, pattern, ..
        }
        | Query::Construct {
            dataset, pattern, ..
        }
        | Query::Describe {
            dataset, pattern, ..
        }
        | Query::Ask {
            dataset, pattern, ..
        } => (dataset, pattern),
    };
    if pattern_has_service(pattern) {
        Some(QueryRefusal::FederatedQuery)
    } else if dataset.is_some() {
        Some(QueryRefusal::DatasetClause)
    } else {
        None
    }
}

/// Whether `pattern`, or any pattern nested in it (an `EXISTS` inside a `FILTER` or a `BIND`
/// included), is a `SERVICE`. Every variant is spelled out, so a new one in a later `spargebra`
/// fails to compile here instead of being skipped.
fn pattern_has_service(pattern: &GraphPattern) -> bool {
    match pattern {
        GraphPattern::Service { .. } => true,
        GraphPattern::Bgp { .. } | GraphPattern::Path { .. } | GraphPattern::Values { .. } => false,
        GraphPattern::Join { left, right }
        | GraphPattern::Lateral { left, right }
        | GraphPattern::Union { left, right }
        | GraphPattern::Minus { left, right } => {
            pattern_has_service(left) || pattern_has_service(right)
        }
        GraphPattern::LeftJoin {
            left,
            right,
            expression,
        } => {
            pattern_has_service(left)
                || pattern_has_service(right)
                || expression.as_ref().is_some_and(expression_has_service)
        }
        GraphPattern::Filter { expr, inner } => {
            expression_has_service(expr) || pattern_has_service(inner)
        }
        GraphPattern::Extend {
            inner, expression, ..
        } => pattern_has_service(inner) || expression_has_service(expression),
        GraphPattern::OrderBy { inner, expression } => {
            pattern_has_service(inner)
                || expression.iter().any(|order| match order {
                    OrderExpression::Asc(expression) | OrderExpression::Desc(expression) => {
                        expression_has_service(expression)
                    }
                })
        }
        GraphPattern::Group {
            inner, aggregates, ..
        } => {
            pattern_has_service(inner)
                || aggregates.iter().any(|(_, aggregate)| match aggregate {
                    AggregateExpression::CountSolutions { .. } => false,
                    AggregateExpression::FunctionCall { expr, .. } => expression_has_service(expr),
                })
        }
        GraphPattern::Graph { inner, .. }
        | GraphPattern::Project { inner, .. }
        | GraphPattern::Distinct { inner }
        | GraphPattern::Reduced { inner }
        | GraphPattern::Slice { inner, .. } => pattern_has_service(inner),
    }
}

/// Whether `expression` holds an `EXISTS` (or `NOT EXISTS`) whose pattern has a `SERVICE`.
fn expression_has_service(expression: &Expression) -> bool {
    match expression {
        Expression::Exists(pattern) => pattern_has_service(pattern),
        Expression::NamedNode(_)
        | Expression::Literal(_)
        | Expression::Variable(_)
        | Expression::Bound(_) => false,
        Expression::Or(a, b)
        | Expression::And(a, b)
        | Expression::Equal(a, b)
        | Expression::SameTerm(a, b)
        | Expression::Greater(a, b)
        | Expression::GreaterOrEqual(a, b)
        | Expression::Less(a, b)
        | Expression::LessOrEqual(a, b)
        | Expression::Add(a, b)
        | Expression::Subtract(a, b)
        | Expression::Multiply(a, b)
        | Expression::Divide(a, b) => expression_has_service(a) || expression_has_service(b),
        Expression::UnaryPlus(inner) | Expression::UnaryMinus(inner) | Expression::Not(inner) => {
            expression_has_service(inner)
        }
        Expression::In(needle, haystack) => {
            expression_has_service(needle) || haystack.iter().any(expression_has_service)
        }
        Expression::If(condition, then, otherwise) => {
            expression_has_service(condition)
                || expression_has_service(then)
                || expression_has_service(otherwise)
        }
        Expression::Coalesce(arguments) | Expression::FunctionCall(_, arguments) => {
            arguments.iter().any(expression_has_service)
        }
    }
}

/// The evaluator's handler for every `SERVICE`, in place of oxigraph's HTTP client: it refuses
/// each one without making a request.
pub struct RefuseServices;

impl DefaultServiceHandler for RefuseServices {
    type Error = QueryRefusal;

    fn handle(
        &self,
        _service_name: &NamedNode,
        _pattern: &GraphPattern,
        _base_iri: Option<&Iri<String>>,
    ) -> Result<QuerySolutionIter<'static>, Self::Error> {
        Err(QueryRefusal::FederatedQuery)
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use spargebra::SparqlParser;

    fn refusal_of(sparql: &str) -> Option<QueryRefusal> {
        let query = SparqlParser::new()
            .parse_query(sparql)
            .expect("the query parses");
        refusal(&query)
    }

    #[test]
    fn a_plain_query_may_run() {
        assert_eq!(refusal_of("SELECT * WHERE { ?s ?p ?o }"), None);
    }

    #[test]
    fn service_is_refused_wherever_it_sits() {
        for sparql in [
            "SELECT * WHERE { SERVICE <http://example.org/sparql> { ?s ?p ?o } }",
            "SELECT * WHERE { SERVICE SILENT <http://example.org/sparql> { ?s ?p ?o } }",
            "SELECT * WHERE { BIND(<http://example.org/sparql> AS ?e) SERVICE ?e { ?s ?p ?o } }",
            "SELECT * WHERE { ?s ?p ?o OPTIONAL { SERVICE <http://example.org/sparql> { ?s ?q ?v } } }",
            "SELECT * WHERE { { ?s ?p ?o } UNION { SERVICE <http://example.org/sparql> { ?s ?p ?o } } }",
            "SELECT * WHERE { ?s ?p ?o MINUS { SERVICE <http://example.org/sparql> { ?s ?p ?o } } }",
            "SELECT * WHERE { GRAPH ?g { SERVICE <http://example.org/sparql> { ?s ?p ?o } } }",
            "SELECT * WHERE { { SELECT ?s WHERE { SERVICE <http://example.org/sparql> { ?s ?p ?o } } LIMIT 1 } }",
            "SELECT * WHERE { ?s ?p ?o FILTER EXISTS { SERVICE <http://example.org/sparql> { ?s ?p ?o } } }",
            "SELECT * WHERE { ?s ?p ?o FILTER(!EXISTS { SERVICE <http://example.org/sparql> { ?s ?p ?o } }) }",
            "SELECT * WHERE { ?s ?p ?o BIND(EXISTS { SERVICE <http://example.org/sparql> { ?s ?p ?o } } AS ?b) }",
            "SELECT ?s WHERE { ?s ?p ?o } ORDER BY (EXISTS { SERVICE <http://example.org/sparql> { ?s ?p ?o } })",
            "SELECT (SUM(IF(EXISTS { SERVICE <http://example.org/sparql> { ?s ?p ?o } }, 1, 0)) AS ?n) WHERE { ?s ?p ?o }",
            "ASK { SERVICE <http://example.org/sparql> { ?s ?p ?o } }",
            "CONSTRUCT { ?s ?p ?o } WHERE { SERVICE <http://example.org/sparql> { ?s ?p ?o } }",
            "DESCRIBE ?s WHERE { SERVICE <http://example.org/sparql> { ?s ?p ?o } }",
        ] {
            assert_eq!(
                refusal_of(sparql),
                Some(QueryRefusal::FederatedQuery),
                "{sparql}"
            );
        }
    }

    #[test]
    fn a_dataset_clause_is_refused() {
        for sparql in [
            "SELECT * FROM <http://example.org/g> WHERE { ?s ?p ?o }",
            "SELECT * FROM NAMED <http://example.org/g> WHERE { GRAPH ?g { ?s ?p ?o } }",
        ] {
            assert_eq!(
                refusal_of(sparql),
                Some(QueryRefusal::DatasetClause),
                "{sparql}"
            );
        }
    }
}
