//! The field filters of the catalogue ("facets"), read from the request and turned into SQL.
//!
//! A facet is a condition on `resource_field_values` (see `resource_fields.rs`), added to the same
//! query that filters the rest of the list, so one statement filters, orders, counts and pages.
//!
//! A facet arrives as URL parameters: `facet_value=<field>|<value>` (repeat it for alternatives on
//! one field) and `facet_range=<field>|<from>|<to>` (an empty end is open). Values are only ever
//! bound as query parameters, never written into the SQL, and a field is checked to be an absolute
//! IRI the way `federated-catalog-server` checks the fields of the searches it sends on.
//! Facets combine with AND; the values of one facet are alternatives. Each facet is met by some
//! value somewhere in the resource's document, not necessarily on the same node as another's.
//!
//! The server does not need the schema to apply a facet: a value is compared as text (so a
//! language tag or datatype doesn't stop a match, and an IRI matches its own string), and a range
//! is a date range when its bounds are dates and a number range when they are numbers.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use sparql_text::{iri_term, is_date, is_decimal};
use sqlx::{Postgres, QueryBuilder};

use crate::error::AppError;

/// The URL parameter carrying one picked value: `<field>|<value>`.
pub const VALUE_PARAM: &str = "facet_value";

/// The URL parameter carrying one range: `<field>|<from>|<to>`.
pub const RANGE_PARAM: &str = "facet_range";

/// Separates a field from its value in a parameter. A field is an IRI, which cannot contain `|`,
/// so splitting at the first one is unambiguous even when the value does.
const SEPARATOR: char = '|';

/// The most facets one request may carry.
pub const MAX_FACETS: usize = 20;
/// The most values one facet may pick.
pub const MAX_VALUES_PER_FACET: usize = 50;
/// The longest value a facet may carry, in characters.
pub const MAX_VALUE_CHARS: usize = 1000;

/// One facet: what the resources must have for one field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Facet {
    /// The field has at least one of `values`.
    Values {
        field_path: String,
        values: Vec<String>,
    },
    /// The field has a value from `from` up to `to`, both included; an end left out is open.
    Range { field_path: String, bounds: Bounds },
}

/// The ends of a range, which are both dates or both numbers, never one of each.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bounds {
    Dates {
        from: Option<NaiveDate>,
        to: Option<NaiveDate>,
    },
    /// Numbers in their written form, which Postgres reads as `numeric` without losing digits.
    Numbers {
        from: Option<String>,
        to: Option<String>,
    },
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidRequest(message.into())
}

fn checked_value(field: &str, value: &str) -> Result<(), AppError> {
    if value.chars().count() > MAX_VALUE_CHARS {
        return Err(invalid(format!(
            "a facet value can be at most {MAX_VALUE_CHARS} characters"
        )));
    }
    if value.trim().is_empty() {
        return Err(invalid(format!("the facet on {field} needs a value")));
    }
    Ok(())
}

/// Checks that `field` is an absolute IRI, which is all a field can be.
///
/// # Errors
///
/// Returns [`AppError::InvalidRequest`] for anything else.
pub fn checked_field(field: &str) -> Result<(), AppError> {
    iri_term(field)
        .map(|_| ())
        .map_err(|error| invalid(error.to_string()))
}

/// The text a list of values is narrowed to, trimmed, or `None` for none (or only blanks).
///
/// # Errors
///
/// Returns [`AppError::InvalidRequest`] for text longer than a facet value may be.
pub fn checked_contains(contains: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(text) = contains.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if text.chars().count() > MAX_VALUE_CHARS {
        return Err(invalid(format!(
            "contains can be at most {MAX_VALUE_CHARS} characters"
        )));
    }
    Ok(Some(text.to_owned()))
}

/// Reads the facets out of a request's query pairs, in the order they first appear.
///
/// # Errors
///
/// Returns [`AppError::InvalidRequest`] for a parameter that isn't `<field>|<value>` (or
/// `<field>|<from>|<to>`), a field that isn't an absolute IRI, an empty or oversized value, a range
/// bound that is neither a date nor a number, or more facets or values than a request may carry.
pub fn parse(pairs: &[(String, String)]) -> Result<Vec<Facet>, AppError> {
    let mut facets: Vec<Facet> = Vec::new();
    let mut value_slots: BTreeMap<String, usize> = BTreeMap::new();

    for (name, raw) in pairs {
        match name.as_str() {
            VALUE_PARAM => {
                let (field, value) = raw
                    .split_once(SEPARATOR)
                    .ok_or_else(|| invalid(format!("{VALUE_PARAM} must be <field>|<value>")))?;
                checked_field(field)?;
                checked_value(field, value)?;
                if let Some(&slot) = value_slots.get(field) {
                    if let Facet::Values { values, .. } = &mut facets[slot] {
                        if values.len() >= MAX_VALUES_PER_FACET {
                            return Err(invalid(format!(
                                "a facet can pick at most {MAX_VALUES_PER_FACET} values, and {field} has more"
                            )));
                        }
                        values.push(value.to_owned());
                    }
                } else {
                    value_slots.insert(field.to_owned(), facets.len());
                    facets.push(Facet::Values {
                        field_path: field.to_owned(),
                        values: vec![value.to_owned()],
                    });
                }
            }
            RANGE_PARAM => {
                let parts: Vec<&str> = raw.splitn(3, SEPARATOR).collect();
                let [field, from, to] = parts.as_slice() else {
                    return Err(invalid(format!(
                        "{RANGE_PARAM} must be <field>|<from>|<to>"
                    )));
                };
                checked_field(field)?;
                let bound = |text: &str| -> Result<Option<String>, AppError> {
                    let text = text.trim();
                    if text.is_empty() {
                        return Ok(None);
                    }
                    checked_value(field, text)?;
                    Ok(Some(text.to_owned()))
                };
                let (from, to) = (bound(from)?, bound(to)?);
                if from.is_none() && to.is_none() {
                    return Err(invalid(format!("the range on {field} needs a bound")));
                }
                facets.push(Facet::Range {
                    field_path: (*field).to_owned(),
                    bounds: bounds(field, from, to)?,
                });
            }
            _ => {}
        }
    }

    if facets.len() > MAX_FACETS {
        return Err(invalid(format!(
            "a search can have at most {MAX_FACETS} facets"
        )));
    }
    Ok(facets)
}

/// Reads a range's ends as two dates or two numbers.
fn bounds(field: &str, from: Option<String>, to: Option<String>) -> Result<Bounds, AppError> {
    let ends: Vec<&String> = [&from, &to].into_iter().flatten().collect();
    if ends.iter().all(|end| is_date(end)) {
        let date = |end: Option<String>| -> Result<Option<NaiveDate>, AppError> {
            end.map(|end| {
                NaiveDate::parse_from_str(&end, "%Y-%m-%d")
                    .map_err(|_| invalid(format!("{end} is not a date")))
            })
            .transpose()
        };
        Ok(Bounds::Dates {
            from: date(from)?,
            to: date(to)?,
        })
    } else if ends.iter().all(|end| is_decimal(end)) {
        Ok(Bounds::Numbers { from, to })
    } else {
        Err(invalid(format!(
            "the range on {field} must run between two dates (YYYY-MM-DD) or two numbers"
        )))
    }
}

/// Appends one condition per facet to a query over `resources r` that already holds a `WHERE`.
///
/// Each is an `EXISTS` over the resource's own rows, so facets on the same field or on different
/// ones simply all have to hold.
pub fn push_conditions(query: &mut QueryBuilder<Postgres>, facets: &[Facet]) {
    for facet in facets {
        query.push(
            " AND EXISTS (SELECT 1 FROM resource_field_values f \
             WHERE f.resource_id = r.id AND f.field = ",
        );
        match facet {
            Facet::Values { field_path, values } => {
                query.push_bind(field_path.clone());
                query.push(" AND f.value = ANY(");
                query.push_bind(values.clone());
                query.push(")");
            }
            Facet::Range { field_path, bounds } => {
                query.push_bind(field_path.clone());
                match bounds {
                    Bounds::Dates { from, to } => {
                        push_bound(query, "f.value_date", ">=", *from, "");
                        push_bound(query, "f.value_date", "<=", *to, "");
                    }
                    Bounds::Numbers { from, to } => {
                        push_bound(query, "f.value_number", ">=", from.clone(), "::numeric");
                        push_bound(query, "f.value_number", "<=", to.clone(), "::numeric");
                    }
                }
            }
        }
        query.push(")");
    }
}

/// ` AND <column> <operator> <bound>` for an end that is there, with `cast` after the parameter.
fn push_bound<'args, T>(
    query: &mut QueryBuilder<Postgres>,
    column: &str,
    operator: &str,
    bound: Option<T>,
    cast: &str,
) where
    T: 'args + sqlx::Encode<'args, Postgres> + sqlx::Type<Postgres>,
{
    if let Some(bound) = bound {
        query.push(format!(" AND {column} {operator} "));
        query.push_bind(bound);
        query.push(cast);
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const TITLE: &str = "http://purl.org/dc/terms/title";
    const ISSUED: &str = "http://purl.org/dc/terms/issued";

    fn pairs(items: &[(&str, &str)]) -> Vec<(String, String)> {
        items
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect()
    }

    #[test]
    fn groups_the_values_picked_on_one_field_as_alternatives() {
        let facets = parse(&pairs(&[
            (VALUE_PARAM, &format!("{TITLE}|a")),
            (VALUE_PARAM, &format!("{ISSUED}|x")),
            (VALUE_PARAM, &format!("{TITLE}|b")),
        ]))
        .expect("valid");

        assert_eq!(
            facets,
            vec![
                Facet::Values {
                    field_path: TITLE.to_owned(),
                    values: vec!["a".to_owned(), "b".to_owned()]
                },
                Facet::Values {
                    field_path: ISSUED.to_owned(),
                    values: vec!["x".to_owned()]
                },
            ]
        );
    }

    #[test]
    fn keeps_a_pipe_inside_a_value() {
        let facets = parse(&pairs(&[(VALUE_PARAM, &format!("{TITLE}|a|b"))])).expect("valid");
        assert_eq!(
            facets,
            vec![Facet::Values {
                field_path: TITLE.to_owned(),
                values: vec!["a|b".to_owned()]
            }]
        );
    }

    #[test]
    fn leaves_out_the_parameters_that_are_not_facets() {
        assert!(
            parse(&pairs(&[("page", "2"), ("type", "x")]))
                .expect("valid")
                .is_empty()
        );
    }

    #[test]
    fn refuses_what_is_not_a_facet() {
        for bad in [
            pairs(&[(VALUE_PARAM, "no-separator")]),
            pairs(&[(VALUE_PARAM, "not an iri|x")]),
            pairs(&[(VALUE_PARAM, &format!("{TITLE}|  "))]),
            pairs(&[(RANGE_PARAM, &format!("{ISSUED}|2020"))]),
            pairs(&[(RANGE_PARAM, &format!("{ISSUED}||"))]),
            pairs(&[(
                VALUE_PARAM,
                &format!("{TITLE}|{}", "x".repeat(MAX_VALUE_CHARS + 1)),
            )]),
        ] {
            assert!(parse(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn refuses_too_many_facets_or_values() {
        let many_fields: Vec<(String, String)> = (0..=MAX_FACETS)
            .map(|index| (VALUE_PARAM.to_owned(), format!("urn:f:{index}|x")))
            .collect();
        assert!(parse(&many_fields).is_err());

        let many_values: Vec<(String, String)> = (0..=MAX_VALUES_PER_FACET)
            .map(|index| (VALUE_PARAM.to_owned(), format!("{TITLE}|{index}")))
            .collect();
        assert!(parse(&many_values).is_err());
    }

    fn sql(facets: &[Facet]) -> String {
        let mut query: QueryBuilder<Postgres> =
            QueryBuilder::new("SELECT 1 FROM resources r WHERE true");
        push_conditions(&mut query, facets);
        query.sql().as_str().to_owned()
    }

    #[test]
    fn no_facets_add_nothing() {
        assert_eq!(sql(&[]), "SELECT 1 FROM resources r WHERE true");
    }

    #[test]
    fn values_are_alternatives_bound_as_parameters() {
        let text = sql(&[Facet::Values {
            field_path: TITLE.to_owned(),
            values: vec!["a'; DROP TABLE resources; --".to_owned(), "c".to_owned()],
        }]);

        assert!(text.contains("f.field = $1 AND f.value = ANY($2)"));
        // Nothing from the request is written into the statement.
        assert!(!text.contains("DROP"));
    }

    #[test]
    fn a_date_range_compares_dates() {
        let facets = parse(&pairs(&[(
            RANGE_PARAM,
            &format!("{ISSUED}|2020-01-01|2020-12-31"),
        )]))
        .expect("valid");

        let text = sql(&facets);
        assert!(text.contains("f.value_date >= $2 AND f.value_date <= $3"));
    }

    #[test]
    fn a_range_with_an_open_end_has_one_condition() {
        let facets =
            parse(&pairs(&[(RANGE_PARAM, &format!("{ISSUED}|2020-01-01|"))])).expect("valid");
        assert_eq!(
            facets,
            vec![Facet::Range {
                field_path: ISSUED.to_owned(),
                bounds: Bounds::Dates {
                    from: NaiveDate::from_ymd_opt(2020, 1, 1),
                    to: None
                }
            }]
        );

        let text = sql(&facets);
        assert!(text.contains("f.value_date >= $2"));
        assert!(!text.contains("<="));
    }

    #[test]
    fn a_number_range_compares_numbers() {
        let facets = parse(&pairs(&[(RANGE_PARAM, "urn:f:size|10.5|")])).expect("valid");
        assert_eq!(
            facets,
            vec![Facet::Range {
                field_path: "urn:f:size".to_owned(),
                bounds: Bounds::Numbers {
                    from: Some("10.5".to_owned()),
                    to: None
                }
            }]
        );
        assert!(sql(&facets).contains("f.value_number >= $2::numeric"));
    }

    #[test]
    fn refuses_a_range_between_a_date_and_a_number() {
        assert!(parse(&pairs(&[(RANGE_PARAM, &format!("{ISSUED}|2020-01-01|5"))])).is_err());
    }

    #[test]
    fn refuses_a_date_that_is_not_on_the_calendar() {
        assert!(parse(&pairs(&[(RANGE_PARAM, &format!("{ISSUED}|2020-02-31|"))])).is_err());
    }

    #[test]
    fn every_facet_has_to_hold() {
        let text = sql(&[
            Facet::Values {
                field_path: TITLE.to_owned(),
                values: vec!["a".to_owned()],
            },
            Facet::Values {
                field_path: ISSUED.to_owned(),
                values: vec!["b".to_owned()],
            },
        ]);

        assert_eq!(text.matches("AND EXISTS").count(), 2);
    }
}
