//! A dataset's identifier, validated, and the summary a catalog gives for it.

use serde::Serialize;
use url::Url;
use utoipa::ToSchema;

/// The longest identifier accepted: far beyond any real IRI, short enough to bound a query.
const MAX_IRI_CHARS: usize = 2048;
const ALLOWED_SCHEMES: [&str; 3] = ["http", "https", "urn"];
/// What may not appear inside a SPARQL `<...>` reference (SPARQL 1.1 grammar, `IRIREF`), plus any
/// whitespace or control character. An identifier containing one could close the reference and
/// add to the query, so it is refused before it gets near one.
const FORBIDDEN_IN_IRI: [char; 8] = ['<', '>', '"', '{', '}', '|', '^', '`'];

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IriError {
    #[error(
        "The dataset identifier must be an absolute IRI such as https://example.org/datasets/1."
    )]
    Invalid,
}

/// An identifier that is safe to put in a query: checked once, here, and carried as this type from
/// then on so nothing downstream has to re-check it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatasetIri(String);

impl DatasetIri {
    /// # Errors
    ///
    /// [`IriError::Invalid`] unless `text` is an absolute `http`, `https` or `urn` IRI without
    /// whitespace or characters that are not allowed inside a SPARQL IRI reference.
    pub fn parse(text: &str) -> Result<Self, IriError> {
        let acceptable = !text.is_empty()
            && text.chars().count() <= MAX_IRI_CHARS
            && !text
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || FORBIDDEN_IN_IRI.contains(&c))
            && Url::parse(text).is_ok_and(|url| ALLOWED_SCHEMES.contains(&url.scheme()));
        if acceptable {
            // Kept exactly as given: a catalog matches the text it holds, not a normalised form.
            Ok(Self(text.to_owned()))
        } else {
            Err(IriError::Invalid)
        }
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// What a catalog says about a dataset.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct DatasetSummary {
    pub identifier: String,
    /// The catalog's own name for it, when it has one in a place this server looks.
    pub title: Option<String>,
}

#[cfg(test)]
// A failed unwrap is the failed assertion in a test.
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn accepts_absolute_iris_and_keeps_them_exactly() {
        for ok in [
            "https://data.health-ri.example/datasets/ehr-linkage-2023",
            "http://localhost:8081/x?y=1#z",
            "urn:fair-data-point:resources:0b4651ae-6c63-468d-afae-9fa2f2b69164",
            "https://Example.org",
        ] {
            assert_eq!(DatasetIri::parse(ok).unwrap().as_str(), ok);
        }
    }

    #[test]
    fn refuses_what_is_not_an_absolute_iri_of_an_allowed_kind() {
        for bad in [
            "",
            "dataset-1",
            "/datasets/1",
            "ftp://example.org/x",
            "javascript:alert(1)",
            "file:///etc/passwd",
        ] {
            assert_eq!(DatasetIri::parse(bad), Err(IriError::Invalid), "{bad}");
        }
    }

    #[test]
    fn refuses_anything_that_could_break_out_of_a_sparql_reference() {
        for bad in [
            "https://example.org/a> } DROP ALL { <b",
            "https://example.org/a b",
            "https://example.org/a\nb",
            "https://example.org/\"x\"",
            "https://example.org/{x}",
            "https://example.org/a|b",
            "https://example.org/a^b",
            "https://example.org/a`b",
            " https://example.org/a",
        ] {
            assert!(DatasetIri::parse(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn refuses_an_absurdly_long_one() {
        let long = format!("https://example.org/{}", "a".repeat(MAX_IRI_CHARS));
        assert!(DatasetIri::parse(&long).is_err());
    }
}
