//! Reading what a FAIR Data Point answers a `SELECT` with: SPARQL query results in JSON.

use oxigraph::model::Term;
use oxigraph::sparql::results::{
    QueryResultsFormat, QueryResultsParser, ReaderQueryResultsParserOutput, ReaderSolutionsParser,
};

/// The rows of a SPARQL JSON results document, or `None` when `body` isn't one (or is an `ASK`
/// answer).
#[must_use]
pub fn solutions(body: &[u8]) -> Option<ReaderSolutionsParser<&[u8]>> {
    match QueryResultsParser::from_format(QueryResultsFormat::Json)
        .for_reader(body)
        .ok()?
    {
        ReaderQueryResultsParserOutput::Solutions(solutions) => Some(solutions),
        ReaderQueryResultsParserOutput::Boolean(_) => None,
    }
}

/// A term's plain text: an IRI, or a literal's value without its datatype or language.
// A term can also be a quoted triple (RDF-star) when a dependency turns that on.
#[allow(clippy::match_wildcard_for_single_variants)]
#[must_use]
pub fn term_text(term: &Term) -> String {
    match term {
        Term::NamedNode(node) => node.as_str().to_owned(),
        Term::Literal(literal) => literal.value().to_owned(),
        other => other.to_string(),
    }
}

/// The text of every value bound to `variable`, in answer order; `None` when `body` isn't
/// readable SPARQL results.
#[must_use]
pub fn read_column(body: &[u8], variable: &str) -> Option<Vec<String>> {
    let mut values = Vec::new();
    for solution in solutions(body)? {
        if let Some(term) = solution.ok()?.get(variable) {
            values.push(term_text(term));
        }
    }
    Some(values)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn reads_one_variable_as_text_skipping_rows_without_it() {
        let body = br#"{"head":{"vars":["v"]},"results":{"bindings":[
            {"v":{"type":"uri","value":"urn:a"}},
            {},
            {"v":{"type":"literal","value":"b","xml:lang":"en"}}]}}"#;

        assert_eq!(
            read_column(body, "v").expect("readable"),
            ["urn:a".to_owned(), "b".to_owned()]
        );
        assert_eq!(read_column(b"not json", "v"), None);
        assert_eq!(read_column(br#"{"head":{},"boolean":true}"#, "v"), None);
    }
}
