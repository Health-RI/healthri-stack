//! Turns a structured search into the SPARQL a FAIR Data Point answers.
//!
//! A search arrives as filter rows (a field, an operator, a value), never as SPARQL: the caller
//! can't make a node run an arbitrary query against every source, and this is the one place the
//! limits are enforced and the filters checked against the fields the sources really declare. The
//! rows are combined with AND, which falls out of one shared `?resource` subject.
//!
//! Everything from outside ends up in the query text, so it is all checked or escaped: a value is
//! escaped as a string literal (or must be an absolute IRI where an IRI is meant), and the paths
//! and datatypes that come from a *source's* schemas are refused unless they are safe to embed.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::fields::{FilterOperator, SearchField, Widget};

/// The most filters one search may carry.
pub const MAX_FILTERS: usize = 20;
/// The longest value a filter may carry, in characters.
pub const MAX_VALUE_CHARS: usize = 1000;

const SH_NODE_SHAPE: &str = "http://www.w3.org/ns/shacl#NodeShape";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_DATE: &str = "http://www.w3.org/2001/XMLSchema#date";

/// One filter row: `field_path` compared to `value` with `operator`.
#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
pub struct Filter {
    pub field_path: String,
    pub operator: FilterOperator,
    pub value: String,
    /// The upper end of a `between` filter.
    pub value_to: Option<String>,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum CompileError {
    #[error("a search can have at most {MAX_FILTERS} filters")]
    TooManyFilters,
    #[error("a filter value can be at most {MAX_VALUE_CHARS} characters")]
    ValueTooLong,
    #[error("{0} is not a field any connected source declares")]
    UnknownField(String),
    #[error("{operator:?} cannot be used on {field}")]
    OperatorNotAllowed {
        field: String,
        operator: FilterOperator,
    },
    #[error("the filter on {0} needs a value")]
    MissingValue(String),
    #[error("{0} is not an absolute IRI")]
    NotAnIri(String),
}

/// A compiled search: the query, and which field each value column of its answer holds.
#[derive(Debug, PartialEq, Eq)]
pub struct CompiledSearch {
    pub sparql: String,
    /// `columns[i]` is the path of the field whose values are in variable `?f{i}`.
    pub columns: Vec<String>,
}

/// Name of the variable holding the values of the `index`th column.
#[must_use]
pub fn column_variable(index: usize) -> String {
    format!("f{index}")
}

/// Compiles `filters` against `fields`, asking for at most `limit` resources.
///
/// # Errors
///
/// Returns a [`CompileError`] for a search that is too big, names a field no source declares,
/// uses an operator the field doesn't take, lacks a value, or has a value that isn't a valid IRI
/// where one is needed.
pub fn compile(
    fields: &[SearchField],
    filters: &[Filter],
    limit: u32,
) -> Result<CompiledSearch, CompileError> {
    if filters.len() > MAX_FILTERS {
        return Err(CompileError::TooManyFilters);
    }
    let fields_by_path: BTreeMap<&str, &SearchField> =
        fields.iter().map(|field| (field.path(), field)).collect();

    let mut triples = Vec::new();
    let mut conditions = Vec::new();
    let mut columns: Vec<String> = Vec::new();
    for (index, filter) in filters.iter().enumerate() {
        let field = fields_by_path
            .get(filter.field_path.as_str())
            .ok_or_else(|| CompileError::UnknownField(filter.field_path.clone()))?;
        let pattern = row_pattern(field, filter, &format!("?m{index}"))?;
        triples.push(pattern.triple);
        conditions.extend(pattern.condition);
        if !columns.contains(&filter.field_path) {
            columns.push(filter.field_path.clone());
        }
    }

    let matching = if triples.is_empty() {
        "?resource ?anyPredicate ?anyObject .".to_owned()
    } else {
        triples.join(" ")
    };
    let condition_clauses = conditions
        .iter()
        .map(|condition| format!(" FILTER({condition})"))
        .collect::<Vec<_>>()
        .concat();
    let variables = (0..columns.len())
        .map(|index| format!(" ?{}", column_variable(index)))
        .collect::<Vec<_>>()
        .concat();
    let optionals = columns
        .iter()
        .enumerate()
        .map(|(index, path)| {
            Ok(format!(
                " OPTIONAL {{ ?resource {} ?{} }}",
                iri_term(path)?,
                column_variable(index)
            ))
        })
        .collect::<Result<Vec<_>, CompileError>>()?
        .concat();

    let sparql = format!(
        "SELECT ?resource{variables} WHERE {{ \
         {{ SELECT DISTINCT ?resource WHERE {{ {matching} \
         FILTER(isIRI(?resource)) FILTER NOT EXISTS {{ ?resource a <{SH_NODE_SHAPE}> }}\
         {condition_clauses} }} ORDER BY ?resource LIMIT {limit} }}{optionals} }}"
    );
    Ok(CompiledSearch { sparql, columns })
}

struct RowPattern {
    triple: String,
    condition: Option<String>,
}

fn row_pattern(
    field: &SearchField,
    filter: &Filter,
    variable: &str,
) -> Result<RowPattern, CompileError> {
    let shape = field.representative_shape();
    let widget = shape.widget();
    if !widget.operators().contains(&filter.operator) {
        return Err(CompileError::OperatorNotAllowed {
            field: filter.field_path.clone(),
            operator: filter.operator,
        });
    }
    let value = checked_value(&filter.field_path, &filter.value)?;
    let path = iri_term(field.path())?;
    let with_variable = || format!("?resource {path} {variable} .");

    Ok(match widget {
        Widget::Date => {
            let datatype = shape.datatype.as_deref().unwrap_or(XSD_DATE);
            let literal = |text: &str| typed_literal(text, datatype);
            let condition = match filter.operator {
                FilterOperator::Before => format!("{variable} < {}", literal(value)?),
                FilterOperator::After => format!("{variable} > {}", literal(value)?),
                FilterOperator::Equals => format!("{variable} = {}", literal(value)?),
                _ => {
                    let upper = filter.value_to.as_deref().unwrap_or_default();
                    let upper = checked_value(&filter.field_path, upper)?;
                    format!(
                        "{variable} >= {} && {variable} <= {}",
                        literal(value)?,
                        literal(upper)?
                    )
                }
            };
            RowPattern {
                triple: with_variable(),
                condition: Some(condition),
            }
        }
        Widget::Boolean => RowPattern {
            triple: format!(
                "?resource {path} {} .",
                typed_literal(if value == "true" { "true" } else { "false" }, XSD_BOOLEAN)?
            ),
            condition: None,
        },
        Widget::Uri | Widget::Select => RowPattern {
            triple: if shape.node_kind.as_deref() == Some("IRI") {
                format!("?resource {path} {} .", iri_term(value)?)
            } else {
                format!("?resource {path} \"{}\" .", escape_literal(value))
            },
            condition: None,
        },
        Widget::Text => match filter.operator {
            FilterOperator::Contains => RowPattern {
                triple: with_variable(),
                condition: Some(format!(
                    "CONTAINS(LCASE(STR({variable})), LCASE(\"{}\"))",
                    escape_literal(value)
                )),
            },
            _ => RowPattern {
                triple: format!("?resource {path} \"{}\" .", escape_literal(value)),
                condition: None,
            },
        },
    })
}

/// A filter's value, which must be there and not too long.
fn checked_value<'a>(field: &str, value: &'a str) -> Result<&'a str, CompileError> {
    if value.chars().count() > MAX_VALUE_CHARS {
        return Err(CompileError::ValueTooLong);
    }
    if value.trim().is_empty() {
        return Err(CompileError::MissingValue(field.to_owned()));
    }
    Ok(value)
}

/// Escapes text for embedding in a double-quoted SPARQL string literal.
fn escape_literal(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for character in text.chars() {
        match character {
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

/// `<iri>`, for an absolute IRI that is safe to put in a query: a scheme, and none of the
/// characters that could end the term early or start another.
fn iri_term(iri: &str) -> Result<String, CompileError> {
    let has_scheme = iri.split_once(':').is_some_and(|(scheme, _)| {
        scheme
            .chars()
            .next()
            .is_some_and(|first| first.is_ascii_alphabetic())
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    });
    let is_safe = !iri.chars().any(|c| {
        c.is_control()
            || c.is_whitespace()
            || matches!(c, '<' | '>' | '"' | '{' | '}' | '|' | '^' | '`' | '\\')
    });
    if has_scheme && is_safe {
        Ok(format!("<{iri}>"))
    } else {
        Err(CompileError::NotAnIri(iri.to_owned()))
    }
}

fn typed_literal(text: &str, datatype: &str) -> Result<String, CompileError> {
    Ok(format!(
        "\"{}\"^^{}",
        escape_literal(text),
        iri_term(datatype)?
    ))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use triple_store::TripleStore;

    use super::*;
    use crate::fields::{PropertyShape, SourceShapes, merge_fields};

    const TITLE: &str = "http://purl.org/dc/terms/title";
    const ISSUED: &str = "urn:issued";
    const OPEN: &str = "urn:open";
    const THEME: &str = "urn:theme";
    const XSD: &str = "http://www.w3.org/2001/XMLSchema#";

    fn shape(path: &str, datatype: Option<&str>, node_kind: Option<&str>) -> PropertyShape {
        PropertyShape {
            path: path.to_owned(),
            name: None,
            datatype: datatype.map(|d| format!("{XSD}{d}")),
            node_kind: node_kind.map(str::to_owned),
            in_values: None,
        }
    }

    fn fields() -> Vec<SearchField> {
        merge_fields(&[SourceShapes {
            source_id: uuid::Uuid::new_v4(),
            label: "alpha".to_owned(),
            base_url: "http://alpha.example".to_owned(),
            shapes: vec![
                shape(TITLE, None, None),
                shape(ISSUED, Some("date"), None),
                shape(OPEN, Some("boolean"), None),
                shape(THEME, None, Some("IRI")),
            ],
        }])
    }

    fn filter(path: &str, operator: FilterOperator, value: &str) -> Filter {
        Filter {
            field_path: path.to_owned(),
            operator,
            value: value.to_owned(),
            value_to: None,
        }
    }

    /// Runs a compiled search against a store and returns the matching resource IRIs.
    fn matching(filters: &[Filter], limit: u32) -> Vec<String> {
        let store = TripleStore::open_in_memory().expect("store");
        store
            .load_turtle(
                "urn:resources",
                r#"@prefix dct: <http://purl.org/dc/terms/> .
                   @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
                   <urn:a> dct:title "Cohort Study" ; <urn:issued> "2024-03-01"^^xsd:date ;
                           <urn:open> true ; <urn:theme> <urn:health> .
                   <urn:b> dct:title "Biobank" ; <urn:issued> "2022-06-01"^^xsd:date ;
                           <urn:open> false ; <urn:theme> <urn:genetics> .
                   <urn:c> dct:title "Cohort of \"quotes\"" ; <urn:issued> "2023-01-01"^^xsd:date .
                   <urn:shape> a <http://www.w3.org/ns/shacl#NodeShape> ; dct:title "Cohort shape" ."#,
            )
            .expect("load");
        let compiled = compile(&fields(), filters, limit).expect("compiles");
        let outcome = store
            .query(&compiled.sparql, &["application/sparql-results+json"])
            .expect("the query runs");
        let json: serde_json::Value = serde_json::from_slice(&outcome.body).expect("json");
        let mut resources: Vec<String> = json["results"]["bindings"]
            .as_array()
            .expect("bindings")
            .iter()
            .map(|row| {
                row["resource"]["value"]
                    .as_str()
                    .expect("resource")
                    .to_owned()
            })
            .collect();
        resources.sort();
        resources.dedup();
        resources
    }

    #[test]
    fn contains_is_case_insensitive_and_skips_shapes() {
        let found = matching(&[filter(TITLE, FilterOperator::Contains, "cohort")], 100);

        assert_eq!(
            found,
            ["urn:a", "urn:c"],
            "the shape titled 'Cohort shape' is not a resource"
        );
    }

    #[test]
    fn equals_matches_the_exact_text() {
        assert_eq!(
            matching(&[filter(TITLE, FilterOperator::Equals, "Biobank")], 100),
            ["urn:b"]
        );
    }

    #[test]
    fn filters_are_anded() {
        let found = matching(
            &[
                filter(TITLE, FilterOperator::Contains, "cohort"),
                filter(OPEN, FilterOperator::Is, "true"),
            ],
            100,
        );

        assert_eq!(found, ["urn:a"]);
    }

    #[test]
    fn dates_compare_before_after_and_between() {
        assert_eq!(
            matching(&[filter(ISSUED, FilterOperator::Before, "2023-06-01")], 100),
            ["urn:b", "urn:c"]
        );
        assert_eq!(
            matching(&[filter(ISSUED, FilterOperator::After, "2023-06-01")], 100),
            ["urn:a"]
        );
        let mut between = filter(ISSUED, FilterOperator::Between, "2022-12-01");
        between.value_to = Some("2023-12-01".to_owned());
        assert_eq!(matching(&[between], 100), ["urn:c"]);
    }

    #[test]
    fn an_iri_field_matches_the_iri() {
        assert_eq!(
            matching(
                &[filter(THEME, FilterOperator::Equals, "urn:genetics")],
                100
            ),
            ["urn:b"]
        );
    }

    #[test]
    fn a_value_with_quotes_is_data_not_query_text() {
        let found = matching(
            &[filter(TITLE, FilterOperator::Contains, "\"quotes\"")],
            100,
        );

        assert_eq!(found, ["urn:c"]);
    }

    #[test]
    fn no_filters_lists_resources_up_to_the_limit() {
        assert_eq!(matching(&[], 2).len(), 2);
    }

    #[test]
    fn rejects_what_the_fields_do_not_allow() {
        let fields = fields();

        assert_eq!(
            compile(
                &fields,
                &[filter("urn:nope", FilterOperator::Equals, "x")],
                10
            )
            .expect_err("is refused"),
            CompileError::UnknownField("urn:nope".to_owned())
        );
        assert!(matches!(
            compile(&fields, &[filter(OPEN, FilterOperator::Contains, "x")], 10),
            Err(CompileError::OperatorNotAllowed { .. })
        ));
        assert_eq!(
            compile(&fields, &[filter(TITLE, FilterOperator::Equals, "  ")], 10)
                .expect_err("is refused"),
            CompileError::MissingValue(TITLE.to_owned())
        );
        assert!(matches!(
            compile(
                &fields,
                &[filter(THEME, FilterOperator::Equals, "not an iri")],
                10
            ),
            Err(CompileError::NotAnIri(_))
        ));
        assert!(matches!(
            compile(
                &fields,
                &[filter(ISSUED, FilterOperator::Between, "2022-01-01")],
                10
            ),
            Err(CompileError::MissingValue(_))
        ));
    }

    #[test]
    fn bounds_the_size_of_a_search() {
        let fields = fields();
        let many = vec![filter(TITLE, FilterOperator::Equals, "x"); MAX_FILTERS + 1];
        let long = "x".repeat(MAX_VALUE_CHARS + 1);

        assert_eq!(
            compile(&fields, &many, 10).expect_err("is refused"),
            CompileError::TooManyFilters
        );
        assert_eq!(
            compile(&fields, &[filter(TITLE, FilterOperator::Equals, &long)], 10)
                .expect_err("is refused"),
            CompileError::ValueTooLong
        );
    }

    #[test]
    fn an_iri_that_could_break_out_of_the_query_is_refused() {
        assert!(iri_term("urn:x> } DROP").is_err());
        assert!(iri_term("urn:ok").is_ok());
        assert!(iri_term("relative").is_err());
    }

    #[test]
    fn a_field_may_be_filtered_twice_but_has_one_value_column() {
        let compiled = compile(
            &fields(),
            &[
                filter(TITLE, FilterOperator::Contains, "a"),
                filter(TITLE, FilterOperator::Contains, "b"),
            ],
            10,
        )
        .expect("compiles");

        assert_eq!(compiled.columns, [TITLE]);
    }
}
