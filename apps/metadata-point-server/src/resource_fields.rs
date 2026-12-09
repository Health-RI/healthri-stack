//! What a resource says about each field, read out of its RDF document into the
//! `resource_field_values` table (see the `0009_resource_field_values` migration).
//!
//! This is what lets the catalogue's field filters be SQL: a filter is a condition on this table,
//! next to the conditions on `resources` itself, so one query filters, orders, counts and pages.
//! The table is a derived read model like the summary columns: it is rewritten whenever a
//! resource is saved, in the same transaction, and rebuilt from the document for rows that
//! predate it. The document stays the source of truth.
//!
//! One row per distinct `(field, value)` of a resource, over every node of its document (a
//! dataset's own license and its publisher's name are both fields of the resource). The value is
//! text: a literal's value, or an IRI's string. A node has no text and is not indexed. A value
//! that is a date (or the date part of a date-time), or a number, also carries it typed, so a
//! range compares dates and numbers rather than text.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use oxigraph::io::{RdfFormat, RdfParser};
use oxigraph::model::{Literal, Term, Triple};
use sparql_text::{DATE_CHARS, is_date};
use sqlx::PgConnection;
use uuid::Uuid;

const XSD: &str = "http://www.w3.org/2001/XMLSchema#";

/// The `xsd` datatypes a number is written in. A plain string that happens to look like a number
/// is not a number, as in SPARQL, where only these compare numerically.
const NUMERIC_TYPES: &[&str] = &[
    "integer",
    "decimal",
    "double",
    "float",
    "int",
    "long",
    "short",
    "byte",
    "nonNegativeInteger",
    "nonPositiveInteger",
    "positiveInteger",
    "negativeInteger",
    "unsignedInt",
    "unsignedLong",
    "unsignedShort",
    "unsignedByte",
];

/// The separator between a date and the time of a date-time.
const DATE_TIME_SEPARATOR: char = 'T';

/// One distinct value a resource has for a field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FieldValue {
    pub field: String,
    pub value: String,
    /// The value as a date, when it is one.
    pub date: Option<NaiveDate>,
    /// The value as a number, in the lexical form Postgres reads as `numeric`, when it is one.
    pub number: Option<String>,
}

fn date_of(text: &str) -> Option<NaiveDate> {
    let day: String = text.chars().take(DATE_CHARS).collect();
    let rest = text.chars().nth(DATE_CHARS);
    let is_whole_date = rest.is_none() || rest == Some(DATE_TIME_SEPARATOR);
    if !is_whole_date || !is_date(&day) {
        return None;
    }
    NaiveDate::parse_from_str(&day, "%Y-%m-%d").ok()
}

fn number_of(literal: &Literal) -> Option<String> {
    let is_numeric = literal
        .datatype()
        .as_str()
        .strip_prefix(XSD)
        .is_some_and(|name| NUMERIC_TYPES.contains(&name));
    let text = literal.value().trim();
    // `numeric` has no infinities, and "NaN" is not a number to compare with.
    (is_numeric && text.parse::<f64>().is_ok_and(f64::is_finite)).then(|| text.to_owned())
}

/// The distinct values `turtle` gives each field; empty for a document that cannot be read (a
/// draft is stored unvalidated, and an unreadable one has said nothing).
#[must_use]
pub fn derive(turtle: &str) -> Vec<FieldValue> {
    let mut found: BTreeMap<(String, String), FieldValue> = BTreeMap::new();
    for triple in RdfParser::from_format(RdfFormat::Turtle)
        .for_slice(turtle.as_bytes())
        .filter_map(Result::ok)
        .map(Triple::from)
    {
        let (value, date, number) = match &triple.object {
            Term::NamedNode(node) => (node.as_str().to_owned(), None, None),
            Term::Literal(literal) => (
                literal.value().to_owned(),
                date_of(literal.value()),
                number_of(literal),
            ),
            _ => continue,
        };
        // Postgres text cannot hold a NUL, and a value that is not text cannot be asked for.
        if value.contains('\0') {
            continue;
        }
        let key = (triple.predicate.as_str().to_owned(), value.clone());
        let entry = found.entry(key).or_insert_with(|| FieldValue {
            field: triple.predicate.as_str().to_owned(),
            value,
            date: None,
            number: None,
        });
        // The same text written with two datatypes keeps whichever typed reading there is.
        entry.date = entry.date.or(date);
        entry.number = entry.number.take().or(number);
    }
    found.into_values().collect()
}

/// Replaces the stored values of resource `id` with `values`, and marks it indexed.
///
/// Called inside the transaction that saves the resource, so a resource never shows a document its
/// filters do not know.
///
/// # Errors
///
/// Returns an error if a query fails.
pub async fn replace(
    connection: &mut PgConnection,
    id: Uuid,
    values: &[FieldValue],
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM resource_field_values WHERE resource_id = $1")
        .bind(id)
        .execute(&mut *connection)
        .await?;
    sqlx::query(
        "INSERT INTO resource_field_values (resource_id, field, value, value_date, value_number) \
         SELECT $1, t.field, t.value, t.value_date, CAST(t.value_number AS numeric) \
         FROM UNNEST($2::text[], $3::text[], $4::date[], $5::text[]) \
         AS t(field, value, value_date, value_number)",
    )
    .bind(id)
    .bind(values.iter().map(|v| v.field.clone()).collect::<Vec<_>>())
    .bind(values.iter().map(|v| v.value.clone()).collect::<Vec<_>>())
    .bind(values.iter().map(|v| v.date).collect::<Vec<_>>())
    .bind(values.iter().map(|v| v.number.clone()).collect::<Vec<_>>())
    .execute(&mut *connection)
    .await?;
    sqlx::query("UPDATE resources SET fields_indexed = true WHERE id = $1")
        .bind(id)
        .execute(&mut *connection)
        .await?;
    Ok(())
}

/// Indexes every resource that predates the table.
///
/// Run once at startup; a no-op once every row is indexed, since saving always indexes. One
/// resource at a time, each in its own transaction, so a large catalogue is never held in memory.
///
/// # Errors
///
/// Returns an error if reading or writing a row fails.
pub async fn backfill(db: &sqlx::PgPool) -> Result<usize, sqlx::Error> {
    let pending: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM resources WHERE NOT fields_indexed")
            .fetch_all(db)
            .await?;
    for id in &pending {
        let mut tx = db.begin().await?;
        let document: Option<String> =
            sqlx::query_scalar("SELECT rdf_document FROM resources WHERE id = $1 FOR UPDATE")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(document) = document {
            replace(&mut tx, *id, &derive(&document)).await?;
        }
        tx.commit().await?;
    }
    Ok(pending.len())
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const DOCUMENT: &str = r#"
        @prefix dct: <http://purl.org/dc/terms/> .
        @prefix dcat: <http://www.w3.org/ns/dcat#> .
        @prefix foaf: <http://xmlns.com/foaf/0.1/> .
        @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
        <urn:dataset> a dcat:Dataset ;
            dct:title "Cohort"@en, "Kohorte"@de ;
            dct:license <urn:license:cc-by> ;
            dct:issued "2020-05-17"^^xsd:date ;
            dct:modified "2021-01-02T10:00:00Z"^^xsd:dateTime ;
            dcat:byteSize "1024"^^xsd:integer ;
            dct:identifier "42" ;
            dct:publisher <urn:publisher> ;
            dct:spatial [ a dct:Location ] .
        <urn:publisher> foaf:name "Health-RI" .
    "#;

    fn value<'a>(values: &'a [FieldValue], field: &str, text: &str) -> &'a FieldValue {
        values
            .iter()
            .find(|v| v.field.ends_with(field) && v.value == text)
            .expect("the document has that value")
    }

    #[test]
    fn reads_literals_and_iris_from_every_node() {
        let values = derive(DOCUMENT);
        value(&values, "/title", "Cohort");
        value(&values, "/title", "Kohorte");
        value(&values, "/license", "urn:license:cc-by");
        // A field of the publisher is a field of the resource.
        value(&values, "/name", "Health-RI");
    }

    #[test]
    fn a_node_has_no_text_and_is_not_indexed() {
        let values = derive(DOCUMENT);
        assert!(values.iter().all(|v| !v.field.ends_with("/spatial")));
    }

    #[test]
    fn a_date_and_the_date_part_of_a_date_time_are_dates() {
        let values = derive(DOCUMENT);
        assert_eq!(
            value(&values, "/issued", "2020-05-17").date,
            NaiveDate::from_ymd_opt(2020, 5, 17)
        );
        assert_eq!(
            value(&values, "/modified", "2021-01-02T10:00:00Z").date,
            NaiveDate::from_ymd_opt(2021, 1, 2)
        );
    }

    #[test]
    fn a_number_is_a_number_only_when_typed_as_one() {
        let values = derive(DOCUMENT);
        assert_eq!(
            value(&values, "byteSize", "1024").number.as_deref(),
            Some("1024")
        );
        // A string of digits is an identifier, not a quantity.
        assert_eq!(value(&values, "/identifier", "42").number, None);
    }

    #[test]
    fn text_that_only_starts_like_a_date_is_not_one() {
        assert_eq!(date_of("2020-05-17 and more"), None);
        assert_eq!(date_of("2020-13-01"), None);
        assert_eq!(date_of("2020-02-30"), None);
        assert_eq!(date_of("2020-05"), None);
    }

    #[test]
    fn a_value_is_stored_once_however_often_it_is_said() {
        let values = derive(r#"<urn:a> <urn:p> "x" . <urn:b> <urn:p> "x" . <urn:c> <urn:p> "y" ."#);
        assert_eq!(values.len(), 2);
    }

    #[test]
    fn an_unreadable_document_has_no_values() {
        assert!(derive("this is not turtle").is_empty());
    }

    #[test]
    fn non_finite_numbers_are_not_numbers() {
        let values = derive(
            r#"@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
               <urn:a> <urn:p> "NaN"^^xsd:double, "INF"^^xsd:double, "1.5E3"^^xsd:double ."#,
        );
        assert_eq!(value(&values, "p", "NaN").number, None);
        assert_eq!(value(&values, "p", "INF").number, None);
        assert_eq!(
            value(&values, "p", "1.5E3").number.as_deref(),
            Some("1.5E3")
        );
    }
}
