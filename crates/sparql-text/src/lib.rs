//! The small rules for putting text from outside into a SPARQL query, and for deciding whether a
//! bound is a date or a number.
//!
//! A search arrives as free text and facets, never as SPARQL. `federated-catalog-server` turns one
//! into a query for each source it asks, and must embed values the same way every time: a value
//! escaped as a string literal, an IRI only when it is safe to write between `<` and `>`, a range
//! bound only when it is a date or a number. `fair-data-point-server` applies the same facets in SQL
//! and shares the date, number and IRI rules, so a catalogue and its sources agree on what a bound
//! or a field is. Kept in one place so the two cannot drift apart, and so the one place that decides what
//! is safe is small enough to read.

/// The datatype a numeric bound is written in.
pub const XSD_DECIMAL: &str = "http://www.w3.org/2001/XMLSchema#decimal";

/// How many characters of a date or date-time value are its date: `YYYY-MM-DD`.
pub const DATE_CHARS: usize = 10;

/// An IRI that cannot be written safely into a query.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0} is not an absolute IRI")]
pub struct NotAnIri(pub String);

/// Escapes text for embedding in a double-quoted SPARQL string literal.
#[must_use]
pub fn escape_literal(text: &str) -> String {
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
///
/// # Errors
///
/// Returns [`NotAnIri`] for anything else.
pub fn iri_term(iri: &str) -> Result<String, NotAnIri> {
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
        Err(NotAnIri(iri.to_owned()))
    }
}

/// Whether `text` is a calendar date written `YYYY-MM-DD` (digits only; the month and day are
/// checked for range, not against the calendar).
#[must_use]
pub fn is_date(text: &str) -> bool {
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
#[must_use]
pub fn is_decimal(text: &str) -> bool {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let digits = |part: &str| part.chars().all(|c| c.is_ascii_digit());
    !(whole.is_empty() && fraction.is_empty()) && digits(whole) && digits(fraction)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_what_could_end_a_literal() {
        assert_eq!(escape_literal(r#"a "b" \ c"#), r#"a \"b\" \\ c"#);
        assert_eq!(escape_literal("a\nb\tc\r"), "a\\nb\\tc\\r");
    }

    #[test]
    fn writes_a_safe_iri_between_angle_brackets() {
        assert_eq!(
            iri_term("http://example.org/a#b").as_deref(),
            Ok("<http://example.org/a#b>")
        );
        assert_eq!(iri_term("urn:e2e:x").as_deref(), Ok("<urn:e2e:x>"));
    }

    #[test]
    fn refuses_an_iri_that_could_break_out_of_its_term() {
        for bad in [
            "no-scheme",
            "1http://x",
            "http://x/> } DROP",
            "http://x/a b",
            "http://x/\"",
            "http://x/\n",
            "",
        ] {
            assert!(iri_term(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn knows_a_date_from_a_number() {
        assert!(is_date("2026-11-13"));
        assert!(!is_date("2026-13-01"));
        assert!(!is_date("2026-1-1"));
        assert!(!is_date("2026"));
        assert!(is_decimal("12"));
        assert!(is_decimal("-1.5"));
        assert!(is_decimal(".5"));
        assert!(!is_decimal("1.2.3"));
        assert!(!is_decimal("1e5"));
        assert!(!is_decimal(""));
        assert!(!is_decimal("2026-11-13"));
    }
}
