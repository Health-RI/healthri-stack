//! The canonical federated dataset-search query.
//!
//! One CONSTRUCT template used both to build `federated-catalog-server`'s aggregated `dcat:Catalog`
//! document and to answer a search request, sent identically (modulo the per-source `source_iri`
//! binding) to every registered source.
//!
//! `catalog_iri` and `source_iri` are expected to already be validated elsewhere (`catalog_iri`
//! comes from this instance's own `PUBLIC_BASE_URL` config, `source_iri` from a source row
//! already validated at registration time in `federated-catalog-server`'s `sources.rs`) — this module still
//! guards them defensively, since it's the one place they get embedded into a query string.
//! `search.text`, by contrast, is genuinely end-user-controlled and is the one input that gets
//! escaped as a SPARQL string literal rather than rejected outright.

use crate::vocab::{DCAT_NS, DCT_NS};

#[derive(Debug, thiserror::Error)]
pub enum QueryError {
    #[error("not a valid IRI for embedding in a query: {0}")]
    InvalidIri(String),
}

/// Free-text and facet filters for a federated dataset search.
///
/// `limit` bounds how many datasets *this one source* may contribute — federating N sources with
/// `limit` each, not a global result-set limit, since there's no stable way to paginate across
/// independent live sources.
#[derive(Debug, Clone, Default)]
pub struct SearchParams {
    pub text: Option<String>,
    /// A `dcat:theme` IRI to filter on.
    pub theme: Option<String>,
    pub limit: u32,
}

/// Builds the CONSTRUCT query for one source: every `dcat:Dataset` (matching `search`'s filters)
/// gets linked from `catalog_iri` via `dcat:dataset`, tagged with `dct:source <source_iri>`.
///
/// # Errors
///
/// Returns [`QueryError::InvalidIri`] if `catalog_iri`, `source_iri`, or `search.theme` aren't
/// safe to embed as a bare `<...>` IRI reference.
pub fn build_dataset_construct_query(
    catalog_iri: &str,
    source_iri: &str,
    search: &SearchParams,
) -> Result<String, QueryError> {
    let catalog_iri = validated_iri(catalog_iri)?;
    let source_iri = validated_iri(source_iri)?;

    let mut filters = Vec::new();
    if let Some(text) = search.text.as_deref().filter(|text| !text.is_empty()) {
        let escaped = escape_sparql_string_literal(text);
        filters.push(format!(
            "FILTER(CONTAINS(LCASE(?title), LCASE(\"{escaped}\")) || \
             (BOUND(?description) && CONTAINS(LCASE(?description), LCASE(\"{escaped}\"))))"
        ));
    }
    if let Some(theme) = search.theme.as_deref() {
        let theme_iri = validated_iri(theme)?;
        filters.push(format!(
            "FILTER EXISTS {{ ?dataset dcat:theme <{theme_iri}> }}"
        ));
    }
    let filter_clause = filters.join("\n  ");
    let limit = search.limit.max(1);

    Ok(format!(
        "PREFIX dcat: <{DCAT_NS}>\n\
         PREFIX dct: <{DCT_NS}>\n\
         CONSTRUCT {{\n\
         \x20 <{catalog_iri}> dcat:dataset ?dataset .\n\
         \x20 ?dataset a dcat:Dataset ;\n\
         \x20   dct:title ?title ;\n\
         \x20   dct:source <{source_iri}> .\n\
         \x20 ?dataset dct:description ?description .\n\
         }}\n\
         WHERE {{\n\
         \x20 ?dataset a dcat:Dataset ;\n\
         \x20   dct:title ?title .\n\
         \x20 OPTIONAL {{ ?dataset dct:description ?description . }}\n\
         \x20 {filter_clause}\n\
         }}\n\
         LIMIT {limit}"
    ))
}

/// Rejects anything that isn't safe to embed as a bare `<...>` IRI reference in a SPARQL query —
/// no angle brackets, quotes, backslashes, or whitespace, all of which could otherwise break out
/// of the `<...>` token or inject additional triple patterns.
fn validated_iri(iri: &str) -> Result<&str, QueryError> {
    let is_safe = !iri.is_empty()
        && iri
            .chars()
            .all(|c| !matches!(c, '<' | '>' | '"' | '\\' | '{' | '}') && !c.is_whitespace());
    if is_safe {
        Ok(iri)
    } else {
        Err(QueryError::InvalidIri(iri.to_owned()))
    }
}

/// Escapes a free-text value for safe embedding inside a double-quoted SPARQL string literal.
fn escape_sparql_string_literal(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            other => escaped.push(other),
        }
    }
    escaped
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use oxigraph::sparql::SparqlEvaluator;

    fn parses_as_sparql(query: &str) {
        let _ = SparqlEvaluator::new()
            .parse_query(query)
            .expect("generated query must be valid SPARQL");
    }

    #[test]
    fn builds_a_parseable_query_with_no_filters() {
        let query = build_dataset_construct_query(
            "https://catalog.example/api/catalog",
            "https://node.example/",
            &SearchParams::default(),
        )
        .expect("valid IRIs");
        parses_as_sparql(&query);
        assert!(query.contains("dct:source <https://node.example/>"));
    }

    #[test]
    fn escapes_a_quote_in_free_text_rather_than_breaking_out_of_the_literal() {
        let search = SearchParams {
            text: Some(r#"foo" } DROP ALL ; SELECT * WHERE { ?s ?p "bar"#.to_owned()),
            ..Default::default()
        };
        let query = build_dataset_construct_query(
            "https://catalog.example/api/catalog",
            "https://node.example/",
            &search,
        )
        .expect("valid IRIs");
        parses_as_sparql(&query);
    }

    #[test]
    fn escapes_a_backslash_in_free_text() {
        let search = SearchParams {
            text: Some(r"back\slash".to_owned()),
            ..Default::default()
        };
        let query = build_dataset_construct_query(
            "https://catalog.example/api/catalog",
            "https://node.example/",
            &search,
        )
        .expect("valid IRIs");
        parses_as_sparql(&query);
    }

    #[test]
    fn rejects_a_catalog_iri_that_would_break_out_of_its_angle_brackets() {
        let result = build_dataset_construct_query(
            "https://catalog.example/> } DROP ALL ; CONSTRUCT { <x",
            "https://node.example/",
            &SearchParams::default(),
        );
        assert!(matches!(result, Err(QueryError::InvalidIri(_))));
    }

    #[test]
    fn theme_filter_produces_a_parseable_query() {
        let search = SearchParams {
            theme: Some(
                "http://publications.europa.eu/resource/authority/data-theme/HEAL".to_owned(),
            ),
            limit: 50,
            ..Default::default()
        };
        let query = build_dataset_construct_query(
            "https://catalog.example/api/catalog",
            "https://node.example/",
            &search,
        )
        .expect("valid IRIs");
        parses_as_sparql(&query);
        assert!(query.contains("LIMIT 50"));
    }
}
