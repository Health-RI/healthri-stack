//! The small slice of `OData` this mock understands: the URL shapes of a Dataverse Web API request
//! and the `$filter` expressions a consumer is allowed to send. Anything outside it is rejected
//! loudly rather than guessed at, so a consumer can't come to depend on behaviour the real
//! Dataverse wouldn't have.

use serde_json::{Map, Value};
use uuid::Uuid;

/// What a request path under `/api/data/v9.2/` addresses.
#[derive(Debug, PartialEq, Eq)]
pub enum Target {
    /// `incidents`: a whole entity set.
    Set(String),
    /// `incidents(<guid>)`: one record.
    Record { set: String, id: Uuid },
    /// `incidents(<guid>)/<column>` or `.../<column>/$value`: a file column of one record.
    File {
        set: String,
        id: Uuid,
        column: String,
        raw: bool,
    },
}

const VALUE_SEGMENT: &str = "$value";

/// Parses the part of the URL after `/api/data/v9.2/`.
#[must_use]
pub fn parse_target(path: &str) -> Option<Target> {
    let mut segments = path.trim_matches('/').split('/');
    let first = segments.next()?;
    let column = segments.next();
    let value = segments.next();
    if segments.next().is_some() || first.is_empty() {
        return None;
    }

    let Some((set, rest)) = first.split_once('(') else {
        return (column.is_none()).then(|| Target::Set(first.to_owned()));
    };
    let id = Uuid::parse_str(rest.strip_suffix(')')?).ok()?;
    let set = set.to_owned();
    match (column, value) {
        (None, None) => Some(Target::Record { set, id }),
        (Some(column), None) => Some(Target::File {
            set,
            id,
            column: column.to_owned(),
            raw: false,
        }),
        (Some(column), Some(VALUE_SEGMENT)) => Some(Target::File {
            set,
            id,
            column: column.to_owned(),
            raw: true,
        }),
        _ => None,
    }
}

/// One `<field> eq <value>` clause.
#[derive(Debug, PartialEq, Eq)]
pub struct Condition {
    field: String,
    value: Value,
}

const AND: &str = " and ";
const EQ: &str = " eq ";

/// Parses `a eq 1 and b eq 'x' and c eq <guid>`: equality joined by `and`, nothing else.
///
/// # Errors
///
/// Returns a message for any expression outside that subset.
pub fn parse_filter(filter: &str) -> Result<Vec<Condition>, String> {
    filter
        .split(AND)
        .map(|clause| {
            let (field, value) = clause.split_once(EQ).ok_or_else(|| {
                format!("unsupported filter clause: only `eq` is supported ({clause})")
            })?;
            Ok(Condition {
                field: field.trim().to_owned(),
                value: parse_value(value.trim())?,
            })
        })
        .collect()
}

fn parse_value(raw: &str) -> Result<Value, String> {
    if let Some(quoted) = raw
        .strip_prefix('\'')
        .and_then(|rest| rest.strip_suffix('\''))
    {
        // OData escapes a quote inside a string literal by doubling it.
        return Ok(Value::String(quoted.replace("''", "'")));
    }
    match raw {
        "true" => return Ok(Value::Bool(true)),
        "false" => return Ok(Value::Bool(false)),
        _ => {}
    }
    if let Ok(number) = raw.parse::<i64>() {
        return Ok(Value::from(number));
    }
    // Dataverse writes a GUID without quotes; the mock stores one as a lowercase string.
    Uuid::parse_str(raw)
        .map(|id| Value::String(id.to_string()))
        .map_err(|_| format!("unsupported filter value: {raw}"))
}

#[must_use]
pub fn matches(record: &Map<String, Value>, conditions: &[Condition]) -> bool {
    conditions
        .iter()
        .all(|condition| record.get(&condition.field) == Some(&condition.value))
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const ID: &str = "0b4651ae-6c63-468d-afae-9fa2f2b69164";

    #[test]
    fn parses_each_target_shape() {
        let id = Uuid::parse_str(ID).unwrap();
        assert_eq!(
            parse_target("incidents"),
            Some(Target::Set("incidents".into()))
        );
        assert_eq!(
            parse_target(&format!("incidents({ID})")),
            Some(Target::Record {
                set: "incidents".into(),
                id
            })
        );
        assert_eq!(
            parse_target(&format!("incidents({ID})/gacheal_plan/$value")),
            Some(Target::File {
                set: "incidents".into(),
                id,
                column: "gacheal_plan".into(),
                raw: true
            })
        );
        assert_eq!(
            parse_target(&format!("incidents({ID})/gacheal_plan")),
            Some(Target::File {
                set: "incidents".into(),
                id,
                column: "gacheal_plan".into(),
                raw: false
            })
        );
    }

    #[test]
    fn rejects_malformed_targets() {
        assert_eq!(parse_target(""), None);
        assert_eq!(parse_target("incidents(not-a-guid)"), None);
        assert_eq!(parse_target("incidents/extra"), None);
        assert_eq!(parse_target(&format!("incidents({ID})/a/b")), None);
        assert_eq!(parse_target(&format!("incidents({ID})/a/$value/x")), None);
    }

    #[test]
    fn parses_equality_filters_joined_by_and() {
        let conditions = parse_filter(&format!(
            "statecode eq 0 and _primarycontactid_value eq {ID} and t eq 'it''s'"
        ))
        .unwrap();
        assert_eq!(conditions.len(), 3);
        assert_eq!(conditions[0].value, Value::from(0));
        assert_eq!(conditions[1].value, Value::String(ID.into()));
        assert_eq!(conditions[2].value, Value::String("it's".into()));
    }

    #[test]
    fn rejects_filters_outside_the_supported_subset() {
        assert!(parse_filter("a gt 1").is_err());
        assert!(parse_filter("a eq 1 or b eq 2").is_err());
        assert!(parse_filter("a eq somethingelse").is_err());
    }

    #[test]
    fn matches_only_when_every_condition_holds() {
        let record: Map<String, Value> =
            serde_json::from_str(r#"{"statecode":0,"title":"x"}"#).unwrap();
        assert!(matches(&record, &parse_filter("statecode eq 0").unwrap()));
        assert!(matches(
            &record,
            &parse_filter("statecode eq 0 and title eq 'x'").unwrap()
        ));
        assert!(!matches(&record, &parse_filter("statecode eq 1").unwrap()));
        assert!(!matches(&record, &parse_filter("missing eq 1").unwrap()));
    }
}
