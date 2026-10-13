//! Turns a structured search into the SPARQL a FAIR Data Point answers.
//!
//! A search arrives as free text and facets (a field with the values to pick, or with a range),
//! never as SPARQL: the caller can't make a node run an arbitrary query against every source, and
//! this is the one place the limits are enforced and the facets checked against the fields the
//! sources really declare. Facets are combined with AND, which falls out of one shared
//! `?resource` subject; the values picked within one facet are alternatives (any may match). The
//! same goes for the queries that list a field's values for a facet to offer.
//!
//! Everything from outside ends up in the query text, so it is all checked or escaped: a value is
//! escaped as a string literal (or must be an absolute IRI where an IRI is meant, a date or a
//! number where a range bound is), and the paths that come from a *source's* schemas are refused
//! unless they are safe to embed.

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::fields::{FacetKind, SearchField, Widget};

/// The most facets one search may carry.
pub const MAX_FACETS: usize = 20;
/// The most values one facet may pick.
pub const MAX_VALUES_PER_FACET: usize = 50;
/// The longest value (or free text) a search may carry, in characters.
pub const MAX_VALUE_CHARS: usize = 1000;

const XSD_DECIMAL: &str = "http://www.w3.org/2001/XMLSchema#decimal";
/// How many characters of a date or date-time value are its date: `YYYY-MM-DD`.
const DATE_CHARS: usize = 10;

/// One facet of a search: what the resources must have for one field.
#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FacetFilter {
    /// The field has at least one of `values`.
    Values {
        field_path: String,
        values: Vec<String>,
    },
    /// The field has a value from `from` up to `to`, both included; an end left out is open. A
    /// date field's bounds are dates (`YYYY-MM-DD`), a number field's are decimal numbers.
    Range {
        field_path: String,
        from: Option<String>,
        to: Option<String>,
    },
}

impl FacetFilter {
    #[must_use]
    pub fn field_path(&self) -> &str {
        match self {
            Self::Values { field_path, .. } | Self::Range { field_path, .. } => field_path,
        }
    }

    const fn kind(&self) -> FacetKind {
        match self {
            Self::Values { .. } => FacetKind::Values,
            Self::Range { .. } => FacetKind::Range,
        }
    }
}

impl fmt::Display for FacetKind {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Values => "picking values",
            Self::Range => "a range",
        })
    }
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum CompileError {
    #[error("a search can have at most {MAX_FACETS} facets")]
    TooManyFacets,
    #[error("a facet can pick at most {MAX_VALUES_PER_FACET} values, and {0} has more")]
    TooManyValues(String),
    #[error("a value can be at most {MAX_VALUE_CHARS} characters")]
    ValueTooLong,
    #[error("{0} is not a field any connected source declares")]
    UnknownField(String),
    #[error("{field} is filtered by {expected}, not by {given}")]
    WrongFacet {
        field: String,
        expected: FacetKind,
        given: FacetKind,
    },
    #[error("the facet on {0} needs a value")]
    MissingValue(String),
    #[error("{0} is not an absolute IRI")]
    NotAnIri(String),
    #[error("{0} is not a date (YYYY-MM-DD)")]
    NotADate(String),
    #[error("{0} is not a number")]
    NotANumber(String),
    #[error("{0} is a date field, which has no values to list")]
    NothingToList(String),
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

/// Compiles a search for resources that contain `text` in any of their values (when given) and
/// match every one of `facets`, asking for at most `limit` resources.
///
/// # Errors
///
/// Returns a [`CompileError`] for a search that is too big, names a field no source declares,
/// filters a field the wrong way, lacks a value, or has a value that isn't valid for its field.
pub fn compile(
    fields: &[SearchField],
    text: Option<&str>,
    facets: &[FacetFilter],
    limit: u32,
) -> Result<CompiledSearch, CompileError> {
    if facets.len() > MAX_FACETS {
        return Err(CompileError::TooManyFacets);
    }
    let fields_by_path: BTreeMap<&str, &SearchField> =
        fields.iter().map(|field| (field.path(), field)).collect();

    let mut patterns = Vec::new();
    if let Some(text) = text.map(str::trim).filter(|text| !text.is_empty()) {
        patterns.push(text_pattern(text)?);
    }
    let mut columns: Vec<String> = Vec::new();
    for (index, facet) in facets.iter().enumerate() {
        let field = fields_by_path
            .get(facet.field_path())
            .ok_or_else(|| CompileError::UnknownField(facet.field_path().to_owned()))?;
        patterns.push(facet_pattern(field, facet, &format!("?m{index}"))?);
        if !columns.iter().any(|path| path == facet.field_path()) {
            columns.push(facet.field_path().to_owned());
        }
    }

    let matching = if patterns.is_empty() {
        "?resource ?anyPredicate ?anyObject .".to_owned()
    } else {
        patterns.join(" ")
    };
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
         {{ SELECT DISTINCT ?resource WHERE {{ {matching} {RESOURCES_ONLY} }} \
         ORDER BY ?resource LIMIT {limit} }}{optionals} }}"
    );
    Ok(CompiledSearch { sparql, columns })
}

/// Keeps `?resource` to the things a search is about: IRIs that aren't part of a schema. The
/// catalog knows no metadata vocabulary, but it does know the schema languages its sources publish
/// their schemas in, and a FAIR Data Point's SPARQL endpoint serves those schemas next to its
/// resources: a node shape is typed, a property shape often isn't (but always has an `sh:path`),
/// and a schema document may carry an OWL ontology header. Decided by the subject alone, so it
/// holds however an endpoint arranges its graphs.
const RESOURCES_ONLY: &str = "FILTER(isIRI(?resource)) \
     FILTER NOT EXISTS { ?resource a ?schemaType . VALUES ?schemaType { \
     <http://www.w3.org/ns/shacl#NodeShape> <http://www.w3.org/ns/shacl#PropertyShape> \
     <http://www.w3.org/2002/07/owl#Ontology> } } \
     FILTER NOT EXISTS { ?resource <http://www.w3.org/ns/shacl#path> ?anyPath }";

/// Matches a resource with any text value containing `text`, ignoring case.
fn text_pattern(text: &str) -> Result<String, CompileError> {
    if text.chars().count() > MAX_VALUE_CHARS {
        return Err(CompileError::ValueTooLong);
    }
    Ok(format!(
        "?resource ?textProperty ?textValue . FILTER(isLiteral(?textValue) && \
         CONTAINS(LCASE(STR(?textValue)), LCASE(\"{}\")))",
        escape_literal(text)
    ))
}

fn facet_pattern(
    field: &SearchField,
    facet: &FacetFilter,
    variable: &str,
) -> Result<String, CompileError> {
    let shape = field.representative_shape();
    let widget = shape.widget();
    let field_path = facet.field_path();
    if widget.facet() != facet.kind() {
        return Err(CompileError::WrongFacet {
            field: field_path.to_owned(),
            expected: widget.facet(),
            given: facet.kind(),
        });
    }
    let triple = format!("?resource {} {variable} .", iri_term(field.path())?);

    match facet {
        FacetFilter::Values { values, .. } => {
            if values.is_empty() {
                return Err(CompileError::MissingValue(field_path.to_owned()));
            }
            if values.len() > MAX_VALUES_PER_FACET {
                return Err(CompileError::TooManyValues(field_path.to_owned()));
            }
            let values = values
                .iter()
                .map(|value| checked_value(field_path, value))
                .collect::<Result<Vec<_>, _>>()?;
            if shape.node_kind.as_deref() == Some("IRI") {
                let terms = values
                    .iter()
                    .map(|value| iri_term(value))
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(format!(
                    "{triple} VALUES {variable} {{ {} }}",
                    terms.join(" ")
                ))
            } else {
                // Compared as text, so a value matches whatever its language tag or datatype:
                // the values a facet offers are read the same way (see `values_query`).
                let literals: Vec<String> = values
                    .iter()
                    .map(|value| format!("\"{}\"", escape_literal(value)))
                    .collect();
                Ok(format!(
                    "{triple} FILTER(STR({variable}) IN ({}))",
                    literals.join(", ")
                ))
            }
        }
        FacetFilter::Range { from, to, .. } => {
            let bound = |value: Option<&String>| -> Result<Option<String>, CompileError> {
                let Some(value) = value.map(|value| value.trim()).filter(|v| !v.is_empty()) else {
                    return Ok(None);
                };
                checked_value(field_path, value)?;
                if widget == Widget::Date {
                    if !is_date(value) {
                        return Err(CompileError::NotADate(value.to_owned()));
                    }
                    Ok(Some(format!("\"{value}\"")))
                } else {
                    if !is_decimal(value) {
                        return Err(CompileError::NotANumber(value.to_owned()));
                    }
                    Ok(Some(format!("\"{value}\"^^<{XSD_DECIMAL}>")))
                }
            };
            let (from, to) = (bound(from.as_ref())?, bound(to.as_ref())?);
            if from.is_none() && to.is_none() {
                return Err(CompileError::MissingValue(field_path.to_owned()));
            }
            // A date field may hold dates or date-times, with or without a time zone, which
            // SPARQL won't always compare with each other; their first ten characters are the
            // date either way, and ISO dates compare correctly as text.
            let compared = if widget == Widget::Date {
                format!("SUBSTR(STR({variable}), 1, {DATE_CHARS})")
            } else {
                variable.to_owned()
            };
            let conditions: Vec<String> = [
                from.map(|from| format!("{compared} >= {from}")),
                to.map(|to| format!("{compared} <= {to}")),
            ]
            .into_iter()
            .flatten()
            .collect();
            Ok(format!("{triple} FILTER({})", conditions.join(" && ")))
        }
    }
}

/// What to ask a FAIR Data Point to fill one facet with.
#[derive(Debug, PartialEq, Eq)]
pub enum FacetValuesQuery {
    /// The distinct values the field has, as text, in variable `?value`.
    Values(String),
    /// The smallest and largest number the field has, in variables `?min` and `?max`.
    Bounds(String),
}

/// Compiles what a facet on `field_path` offers: its values (those containing `contains`, when
/// given; at most `limit`) for a field filtered by picking values, or its bounds for a number.
///
/// # Errors
///
/// Returns a [`CompileError`] for a field no source declares, a date field (a date range needs no
/// values), or a `contains` that is too long.
pub fn compile_facet_values(
    fields: &[SearchField],
    field_path: &str,
    contains: Option<&str>,
    limit: u32,
) -> Result<FacetValuesQuery, CompileError> {
    let field = fields
        .iter()
        .find(|field| field.path() == field_path)
        .ok_or_else(|| CompileError::UnknownField(field_path.to_owned()))?;
    let path = iri_term(field.path())?;
    match field.representative_shape().widget() {
        Widget::Date => Err(CompileError::NothingToList(field_path.to_owned())),
        Widget::Number => Ok(FacetValuesQuery::Bounds(format!(
            "SELECT (MIN(?v) AS ?min) (MAX(?v) AS ?max) WHERE {{ ?resource {path} ?v . \
             {RESOURCES_ONLY} FILTER(isNumeric(?v)) }}"
        ))),
        Widget::Text | Widget::Uri | Widget::Boolean | Widget::Select => {
            let narrowed = match contains.map(str::trim).filter(|text| !text.is_empty()) {
                Some(text) => {
                    if text.chars().count() > MAX_VALUE_CHARS {
                        return Err(CompileError::ValueTooLong);
                    }
                    format!(
                        " FILTER(CONTAINS(LCASE(?value), LCASE(\"{}\")))",
                        escape_literal(text)
                    )
                }
                None => String::new(),
            };
            Ok(FacetValuesQuery::Values(format!(
                "SELECT DISTINCT ?value WHERE {{ ?resource {path} ?v . {RESOURCES_ONLY} \
                 BIND(STR(?v) AS ?value){narrowed} }} ORDER BY ?value LIMIT {limit}"
            )))
        }
    }
}

/// Asks a FAIR Data Point which properties its resources have a value for, in `?predicate`: the
/// fields a facet can find something with.
#[must_use]
pub fn used_predicates_query() -> String {
    format!("SELECT DISTINCT ?predicate WHERE {{ ?resource ?predicate ?value . {RESOURCES_ONLY} }}")
}

/// A value, which must be there and not too long.
fn checked_value<'a>(field: &str, value: &'a str) -> Result<&'a str, CompileError> {
    if value.chars().count() > MAX_VALUE_CHARS {
        return Err(CompileError::ValueTooLong);
    }
    if value.trim().is_empty() {
        return Err(CompileError::MissingValue(field.to_owned()));
    }
    Ok(value)
}

/// Whether `text` is a calendar date written `YYYY-MM-DD` (digits only; the month and day are
/// checked for range, not against the calendar).
fn is_date(text: &str) -> bool {
    let parts: Vec<&str> = text.split('-').collect();
    let number = |part: &str, digits: usize| {
        part.len() == digits && part.chars().all(|c| c.is_ascii_digit())
    };
    let in_range = |part: &str, max: u8| part.parse::<u8>().is_ok_and(|n| (1..=max).contains(&n));
    matches!(parts.as_slice(), [year, month, day]
        if number(year, 4) && number(month, 2) && number(day, 2)
            && in_range(month, 12) && in_range(day, 31))
}

/// Whether `text` is an `xsd:decimal` lexical form: an optional sign, digits, and an optional
/// fraction.
fn is_decimal(text: &str) -> bool {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let digits = |part: &str| part.chars().all(|c| c.is_ascii_digit());
    !(whole.is_empty() && fraction.is_empty()) && digits(whole) && digits(fraction)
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

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use triple_store::TripleStore;

    use super::*;
    use crate::fields::{PropertyShape, SourceShapes, merge_fields};

    const TITLE: &str = "http://purl.org/dc/terms/title";
    const ISSUED: &str = "urn:issued";
    const MODIFIED: &str = "urn:modified";
    const OPEN: &str = "urn:open";
    const THEME: &str = "urn:theme";
    const RECORDS: &str = "urn:records";
    const XSD: &str = "http://www.w3.org/2001/XMLSchema#";

    fn shape(path: &str, datatype: Option<&str>, node_kind: Option<&str>) -> PropertyShape {
        PropertyShape {
            path: path.to_owned(),
            name: None,
            datatype: datatype.map(|d| format!("{XSD}{d}")),
            node_kind: node_kind.map(str::to_owned),
            in_values: None,
            order: None,
            min_count: None,
        }
    }

    fn fields() -> Vec<SearchField> {
        merge_fields(
            &[SourceShapes {
                source_id: uuid::Uuid::new_v4(),
                label: "alpha".to_owned(),
                base_url: "http://alpha.example".to_owned(),
                shapes: vec![
                    shape(TITLE, None, None),
                    shape(ISSUED, Some("date"), None),
                    shape(MODIFIED, Some("dateTime"), None),
                    shape(OPEN, Some("boolean"), None),
                    shape(THEME, None, Some("IRI")),
                    shape(RECORDS, Some("integer"), None),
                ],
            }],
            &std::collections::BTreeSet::new(),
        )
    }

    fn values(path: &str, values: &[&str]) -> FacetFilter {
        FacetFilter::Values {
            field_path: path.to_owned(),
            values: values.iter().map(|&value| value.to_owned()).collect(),
        }
    }

    fn range(path: &str, from: Option<&str>, to: Option<&str>) -> FacetFilter {
        FacetFilter::Range {
            field_path: path.to_owned(),
            from: from.map(str::to_owned),
            to: to.map(str::to_owned),
        }
    }

    fn store() -> TripleStore {
        let store = TripleStore::open_in_memory().expect("store");
        store
            .load_turtle(
                "urn:resources",
                r#"@prefix dct: <http://purl.org/dc/terms/> .
                   @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
                   <urn:a> dct:title "Cohort Study"@en ; <urn:issued> "2024-03-01"^^xsd:date ;
                           <urn:modified> "2024-03-05T10:00:00Z"^^xsd:dateTime ;
                           <urn:open> true ; <urn:theme> <urn:health> ; <urn:records> 120 .
                   <urn:b> dct:title "Biobank" ; <urn:issued> "2022-06-01"^^xsd:date ;
                           <urn:modified> "2022-06-30T23:00:00"^^xsd:dateTime ;
                           <urn:open> false ; <urn:theme> <urn:genetics> ; <urn:records> 16 .
                   <urn:c> dct:title "Cohort of \"quotes\"" ; <urn:issued> "2023-01-01"^^xsd:date ;
                           <urn:theme> <urn:health>, <urn:genetics> ; <urn:records> 72359 .
                   <urn:shape> a <http://www.w3.org/ns/shacl#NodeShape> ;
                           dct:title "Cohort shape" ; <urn:theme> <urn:shapes> ."#,
            )
            .expect("load");
        // A schema in a graph of its own, as a FAIR Data Point keeps it: an untyped property
        // shape and an ontology header, neither of them a resource.
        store
            .load_turtle(
                "urn:schema",
                r#"@prefix dct: <http://purl.org/dc/terms/> .
                   @prefix sh: <http://www.w3.org/ns/shacl#> .
                   <urn:schema:shape> a sh:NodeShape ; sh:property <urn:schema:shape#title> .
                   <urn:schema:shape#title> sh:path dct:title ; dct:title "Cohort title" .
                   <urn:schema> a <http://www.w3.org/2002/07/owl#Ontology> ;
                                dct:title "Cohort schema" ; <urn:theme> <urn:schemas> ."#,
            )
            .expect("load");
        store
    }

    /// Runs `sparql` against [`store`] and returns the values bound to `variable`, sorted.
    fn run(sparql: &str, variable: &str) -> Vec<String> {
        let outcome = store()
            .query(sparql, &["application/sparql-results+json"])
            .expect("the query runs");
        let json: serde_json::Value = serde_json::from_slice(&outcome.body).expect("json");
        let mut found: Vec<String> = json["results"]["bindings"]
            .as_array()
            .expect("bindings")
            .iter()
            .filter_map(|row| row[variable]["value"].as_str().map(str::to_owned))
            .collect();
        found.sort();
        found.dedup();
        found
    }

    /// The resources a search finds.
    fn matching(text: Option<&str>, facets: &[FacetFilter], limit: u32) -> Vec<String> {
        let compiled = compile(&fields(), text, facets, limit).expect("compiles");
        run(&compiled.sparql, "resource")
    }

    #[test]
    fn free_text_matches_any_value_ignoring_case_and_skips_shapes() {
        assert_eq!(
            matching(Some("cohort"), &[], 100),
            ["urn:a", "urn:c"],
            "the shapes and the schema with 'Cohort' in their titles are not resources"
        );
    }

    #[test]
    fn blank_free_text_is_no_filter() {
        assert_eq!(matching(Some("  "), &[], 100).len(), 3);
    }

    #[test]
    fn the_values_picked_for_a_field_are_alternatives() {
        assert_eq!(
            matching(None, &[values(TITLE, &["Biobank", "Cohort Study"])], 100),
            ["urn:a", "urn:b"],
            "a value matches whatever its language tag"
        );
    }

    #[test]
    fn facets_are_anded() {
        assert_eq!(
            matching(
                Some("cohort"),
                &[
                    values(THEME, &["urn:genetics"]),
                    values(OPEN, &["true", "false"])
                ],
                100
            ),
            Vec::<String>::new(),
            "urn:c has the theme but no open value"
        );
        assert_eq!(
            matching(
                None,
                &[values(THEME, &["urn:genetics"]), values(OPEN, &["false"])],
                100
            ),
            ["urn:b"]
        );
    }

    #[test]
    fn an_iri_field_matches_any_of_the_iris() {
        assert_eq!(
            matching(None, &[values(THEME, &["urn:health", "urn:shapes"])], 100),
            ["urn:a", "urn:c"]
        );
    }

    #[test]
    fn a_date_range_includes_both_ends_and_may_be_open() {
        assert_eq!(
            matching(
                None,
                &[range(ISSUED, Some("2022-06-01"), Some("2023-01-01"))],
                100
            ),
            ["urn:b", "urn:c"]
        );
        assert_eq!(
            matching(None, &[range(ISSUED, Some("2023-01-01"), None)], 100),
            ["urn:a", "urn:c"]
        );
        assert_eq!(
            matching(None, &[range(ISSUED, None, Some("2022-12-31"))], 100),
            ["urn:b"]
        );
    }

    #[test]
    fn a_date_range_compares_the_date_of_a_date_time_with_or_without_a_time_zone() {
        assert_eq!(
            matching(
                None,
                &[range(MODIFIED, Some("2022-06-30"), Some("2024-03-05"))],
                100
            ),
            ["urn:a", "urn:b"]
        );
        assert_eq!(
            matching(None, &[range(MODIFIED, Some("2024-03-06"), None)], 100),
            Vec::<String>::new()
        );
    }

    #[test]
    fn a_number_range_compares_numbers_not_text() {
        assert_eq!(
            matching(None, &[range(RECORDS, Some("100"), Some("1000"))], 100),
            ["urn:a"],
            "as text, \"72359\" would fall between \"100\" and \"1000\""
        );
        assert_eq!(
            matching(None, &[range(RECORDS, None, Some("16.0"))], 100),
            ["urn:b"]
        );
    }

    #[test]
    fn a_value_with_quotes_is_data_not_query_text() {
        assert_eq!(matching(Some("\"quotes\""), &[], 100), ["urn:c"]);
        assert_eq!(
            matching(None, &[values(TITLE, &["Cohort of \"quotes\""])], 100),
            ["urn:c"]
        );
    }

    #[test]
    fn no_filters_lists_resources_up_to_the_limit() {
        assert_eq!(matching(None, &[], 2).len(), 2);
    }

    #[test]
    fn a_facets_field_is_a_value_column_once() {
        let compiled = compile(
            &fields(),
            Some("x"),
            &[
                values(TITLE, &["a"]),
                range(ISSUED, Some("2020-01-01"), None),
                values(TITLE, &["b"]),
            ],
            10,
        )
        .expect("compiles");

        assert_eq!(compiled.columns, [TITLE, ISSUED]);
    }

    #[test]
    fn rejects_what_the_fields_do_not_allow() {
        let fields = fields();
        let refused =
            |facet: FacetFilter| compile(&fields, None, &[facet], 10).expect_err("is refused");

        assert_eq!(
            refused(values("urn:nope", &["x"])),
            CompileError::UnknownField("urn:nope".to_owned())
        );
        assert_eq!(
            refused(values(ISSUED, &["2024-01-01"])),
            CompileError::WrongFacet {
                field: ISSUED.to_owned(),
                expected: FacetKind::Range,
                given: FacetKind::Values,
            }
        );
        assert!(matches!(
            refused(range(TITLE, Some("a"), None)),
            CompileError::WrongFacet { .. }
        ));
        assert_eq!(
            refused(values(TITLE, &[])),
            CompileError::MissingValue(TITLE.to_owned())
        );
        assert_eq!(
            refused(values(TITLE, &[" "])),
            CompileError::MissingValue(TITLE.to_owned())
        );
        assert_eq!(
            refused(range(ISSUED, None, Some(""))),
            CompileError::MissingValue(ISSUED.to_owned())
        );
        assert!(matches!(
            refused(values(THEME, &["not an iri"])),
            CompileError::NotAnIri(_)
        ));
        assert!(matches!(
            refused(range(ISSUED, Some("2024-13-01"), None)),
            CompileError::NotADate(_)
        ));
        assert!(matches!(
            refused(range(ISSUED, Some("01-01-2024"), None)),
            CompileError::NotADate(_)
        ));
        assert!(matches!(
            refused(range(RECORDS, Some("1e3"), None)),
            CompileError::NotANumber(_)
        ));
    }

    #[test]
    fn bounds_the_size_of_a_search() {
        let fields = fields();
        let long = "x".repeat(MAX_VALUE_CHARS + 1);
        let many_values: Vec<String> = (0..=MAX_VALUES_PER_FACET).map(|n| n.to_string()).collect();
        let many_values: Vec<&str> = many_values.iter().map(String::as_str).collect();

        assert_eq!(
            compile(
                &fields,
                None,
                &vec![values(TITLE, &["x"]); MAX_FACETS + 1],
                10
            )
            .expect_err("is refused"),
            CompileError::TooManyFacets
        );
        assert_eq!(
            compile(&fields, None, &[values(TITLE, &many_values)], 10).expect_err("is refused"),
            CompileError::TooManyValues(TITLE.to_owned())
        );
        assert_eq!(
            compile(&fields, None, &[values(TITLE, &[&long])], 10).expect_err("is refused"),
            CompileError::ValueTooLong
        );
        assert_eq!(
            compile(&fields, Some(&long), &[], 10).expect_err("is refused"),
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
    fn dates_and_numbers_are_checked_strictly() {
        assert!(is_date("2024-02-29"));
        assert!(!is_date("2024-2-29"));
        assert!(!is_date("2024-00-10"));
        assert!(!is_date("2024-01-10T00:00"));
        assert!(is_decimal("-12.5"));
        assert!(is_decimal(".5"));
        assert!(is_decimal("7."));
        assert!(!is_decimal("."));
        assert!(!is_decimal("1,5"));
        assert!(!is_decimal("NaN"));
    }

    fn facet_values(path: &str, contains: Option<&str>, limit: u32) -> Vec<String> {
        match compile_facet_values(&fields(), path, contains, limit).expect("compiles") {
            FacetValuesQuery::Values(sparql) => run(&sparql, "value"),
            FacetValuesQuery::Bounds(_) => panic!("expected values"),
        }
    }

    #[test]
    fn a_facet_offers_the_distinct_values_as_text_never_a_shapes() {
        assert_eq!(
            facet_values(THEME, None, 100),
            ["urn:genetics", "urn:health"]
        );
        assert_eq!(
            facet_values(TITLE, None, 100),
            ["Biobank", "Cohort Study", "Cohort of \"quotes\""]
        );
        assert_eq!(facet_values(OPEN, None, 100), ["false", "true"]);
    }

    #[test]
    fn a_facets_values_can_be_narrowed_and_limited() {
        assert_eq!(facet_values(TITLE, Some("COHORT"), 100).len(), 2);
        assert_eq!(facet_values(TITLE, None, 1), ["Biobank"]);
    }

    #[test]
    fn a_number_facet_gets_its_bounds_and_a_date_facet_nothing() {
        let FacetValuesQuery::Bounds(sparql) =
            compile_facet_values(&fields(), RECORDS, None, 10).expect("compiles")
        else {
            panic!("expected bounds");
        };
        assert_eq!(run(&sparql, "min"), ["16"]);
        assert_eq!(run(&sparql, "max"), ["72359"]);

        assert_eq!(
            compile_facet_values(&fields(), ISSUED, None, 10).expect_err("is refused"),
            CompileError::NothingToList(ISSUED.to_owned())
        );
        assert_eq!(
            compile_facet_values(&fields(), "urn:nope", None, 10).expect_err("is refused"),
            CompileError::UnknownField("urn:nope".to_owned())
        );
    }

    #[test]
    fn the_used_predicates_are_those_of_resources_never_of_a_schema() {
        assert_eq!(
            run(&used_predicates_query(), "predicate"),
            [TITLE, ISSUED, MODIFIED, OPEN, RECORDS, THEME]
                .map(str::to_owned)
                .into_iter()
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect::<Vec<_>>(),
            "no sh:property, sh:path or rdf:type from the shapes and the ontology header"
        );
    }
}
