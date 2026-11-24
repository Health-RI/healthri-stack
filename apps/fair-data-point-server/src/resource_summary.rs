//! What a resource is, read out of its RDF document: a title, a description, its types, and the
//! text a search runs over.
//!
//! Computed whenever a resource is saved and stored beside the document (see the
//! `0008_resource_summary_fields` migration), so listing resources never parses RDF. Nothing here
//! needs a schema: the title is whichever common label property the resource's own node carries,
//! so a resource with no schema still gets a name.

use oxigraph::io::{RdfFormat, RdfParser};
use oxigraph::model::{NamedOrBlankNode, Term, Triple};

const RDF_TYPE: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/// Label-like properties in order of preference: the first one the resource has wins.
const TITLE_PREDICATES: &[&str] = &[
    "http://purl.org/dc/terms/title",
    "http://www.w3.org/2000/01/rdf-schema#label",
    "http://www.w3.org/2004/02/skos/core#prefLabel",
    "http://xmlns.com/foaf/0.1/name",
    "http://schema.org/name",
];

const DESCRIPTION_PREDICATES: &[&str] = &[
    "http://purl.org/dc/terms/description",
    "http://www.w3.org/2000/01/rdf-schema#comment",
    "http://www.w3.org/2004/02/skos/core#definition",
    "http://schema.org/description",
];

/// The language a label is preferred in when a property has several.
const PREFERRED_LANGUAGE: &str = "en";

/// How much text surrounds a match in a [`snippet`].
const SNIPPET_CONTEXT_CHARS: usize = 60;

/// The columns derived from one document. [`Default`] (everything empty) is also what an
/// unparsable document yields: drafts are stored unvalidated, and having no title is a truthful
/// description of a document that cannot be read.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct DerivedSummary {
    pub title: Option<String>,
    pub description: Option<String>,
    pub types: Vec<String>,
    pub search_text: String,
    /// The IRI of the node the document is about, when that node has one (not a blank node):
    /// what tells two records describing the same dataset apart from two different datasets.
    /// A persistent identifier is in its canonical form (`pid::canonical_subject`), so two ways of
    /// writing one DOI are one dataset; the stored document keeps the IRI as it was written.
    pub subject_iri: Option<String>,
}

/// A literal read from the document, with the language it was written in.
struct Label {
    value: String,
    language: Option<String>,
}

/// Derives the summary of `turtle`, or an empty one if it cannot be parsed.
#[must_use]
pub fn derive(turtle: &str) -> DerivedSummary {
    let triples: Vec<Triple> = RdfParser::from_format(RdfFormat::Turtle)
        .for_slice(turtle.as_bytes())
        .filter_map(Result::ok)
        .map(Triple::from)
        .collect();
    if triples.is_empty() {
        return DerivedSummary::default();
    }

    let search_text = triples
        .iter()
        .filter_map(|triple| match &triple.object {
            Term::Literal(literal) => Some(literal.value()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n");

    let Some(root) = root_subject(&triples) else {
        return DerivedSummary {
            search_text,
            ..DerivedSummary::default()
        };
    };

    DerivedSummary {
        title: first_label(&triples, &root, TITLE_PREDICATES),
        description: first_label(&triples, &root, DESCRIPTION_PREDICATES),
        types: types_of(&triples, &root),
        search_text,
        subject_iri: match &root {
            NamedOrBlankNode::NamedNode(node) => Some(crate::pid::canonical_subject(node.as_str())),
            NamedOrBlankNode::BlankNode(_) => None,
        },
    }
}

/// The node the document is about: the first typed subject nothing else points at (a dataset's
/// publisher or licence is pointed at, so it is a description of something the resource mentions,
/// not the resource). Falls back to the first typed subject when every one is referenced.
fn root_subject(triples: &[Triple]) -> Option<NamedOrBlankNode> {
    let is_referenced = |subject: &NamedOrBlankNode| {
        let as_object = Term::from(subject.clone());
        triples.iter().any(|triple| triple.object == as_object)
    };
    let typed: Vec<&NamedOrBlankNode> = triples
        .iter()
        .filter(|triple| triple.predicate.as_str() == RDF_TYPE)
        .map(|triple| &triple.subject)
        .collect();
    typed
        .iter()
        .find(|subject| !is_referenced(subject))
        .or_else(|| typed.first())
        .map(|subject| (*subject).clone())
}

fn types_of(triples: &[Triple], subject: &NamedOrBlankNode) -> Vec<String> {
    let mut types: Vec<String> = triples
        .iter()
        .filter(|triple| &triple.subject == subject && triple.predicate.as_str() == RDF_TYPE)
        .filter_map(|triple| match &triple.object {
            Term::NamedNode(node) => Some(node.as_str().to_owned()),
            _ => None,
        })
        .collect();
    types.dedup();
    types
}

/// The value of the first of `predicates` that `subject` has a literal for, preferring
/// [`PREFERRED_LANGUAGE`], then an untagged literal, then whatever there is.
fn first_label(
    triples: &[Triple],
    subject: &NamedOrBlankNode,
    predicates: &[&str],
) -> Option<String> {
    predicates.iter().find_map(|predicate| {
        let labels: Vec<Label> = triples
            .iter()
            .filter(|triple| &triple.subject == subject && triple.predicate.as_str() == *predicate)
            .filter_map(|triple| match &triple.object {
                Term::Literal(literal) => Some(Label {
                    value: literal.value().to_owned(),
                    language: literal.language().map(str::to_owned),
                }),
                _ => None,
            })
            .collect();
        let preferred = labels
            .iter()
            .find(|label| label.language.as_deref() == Some(PREFERRED_LANGUAGE))
            .or_else(|| labels.iter().find(|label| label.language.is_none()))
            .or_else(|| labels.first());
        preferred
            .map(|label| label.value.trim().to_owned())
            .filter(|value| !value.is_empty())
    })
}

/// Escapes `term` for use inside a SQL `LIKE`/`ILIKE` pattern, so a search for `50%` or `a_b`
/// matches those characters literally rather than as wildcards.
#[must_use]
pub fn like_pattern(term: &str) -> String {
    let mut pattern = String::with_capacity(term.len() + 2);
    pattern.push('%');
    for character in term.chars() {
        if matches!(character, '%' | '_' | '\\') {
            pattern.push('\\');
        }
        pattern.push(character);
    }
    pattern.push('%');
    pattern
}

/// A short excerpt of the first line of `search_text` that contains `term`, other than the title
/// and description (which a list already shows): it answers "why did this match?" when the match
/// is somewhere less visible.
#[must_use]
pub fn snippet(
    search_text: &str,
    term: &str,
    title: Option<&str>,
    description: Option<&str>,
) -> Option<String> {
    let needle = term.to_lowercase();
    if needle.is_empty() {
        return None;
    }
    let line = search_text.lines().find(|line| {
        Some(line.trim()) != title
            && Some(line.trim()) != description
            && line.to_lowercase().contains(&needle)
    })?;
    let chars: Vec<char> = line.chars().collect();
    let lowered: Vec<char> = line.to_lowercase().chars().collect();
    let needle_chars: Vec<char> = needle.chars().collect();
    let start = lowered
        .windows(needle_chars.len())
        .position(|window| window == needle_chars.as_slice())
        .unwrap_or(0)
        .min(chars.len());
    let from = start.saturating_sub(SNIPPET_CONTEXT_CHARS);
    let to = (start + needle_chars.len() + SNIPPET_CONTEXT_CHARS).min(chars.len());
    let mut excerpt: String = chars.get(from..to)?.iter().collect();
    if from > 0 {
        excerpt.insert(0, '…');
    }
    if to < chars.len() {
        excerpt.push('…');
    }
    Some(excerpt)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const DATASET: &str = r#"
        @prefix dct: <http://purl.org/dc/terms/> .
        @prefix dcat: <http://www.w3.org/ns/dcat#> .
        @prefix foaf: <http://xmlns.com/foaf/0.1/> .
        <urn:dataset> a dcat:Dataset ;
            dct:title "Kohorte"@de, "Cohort"@en ;
            dct:description "A longitudinal cohort." ;
            dct:publisher <urn:publisher> .
        <urn:publisher> a foaf:Agent ; foaf:name "Health-RI" .
    "#;

    #[test]
    fn reads_the_root_nodes_title_description_and_types() {
        let summary = derive(DATASET);
        assert_eq!(summary.title.as_deref(), Some("Cohort"));
        assert_eq!(
            summary.description.as_deref(),
            Some("A longitudinal cohort.")
        );
        assert_eq!(summary.types, vec!["http://www.w3.org/ns/dcat#Dataset"]);
    }

    #[test]
    fn reads_the_iri_of_the_node_the_document_describes() {
        assert_eq!(derive(DATASET).subject_iri.as_deref(), Some("urn:dataset"));
    }

    #[test]
    fn two_writings_of_one_doi_are_one_dataset() {
        let describing = |subject: &str| {
            derive(&format!(
                "<{subject}> a <http://www.w3.org/ns/dcat#Dataset> ; \
                 <http://purl.org/dc/terms/title> \"Cohort\" ."
            ))
            .subject_iri
        };
        let canonical = Some("https://doi.org/10.5281/zenodo.1".to_owned());
        assert_eq!(describing("http://dx.doi.org/10.5281/ZENODO.1"), canonical);
        assert_eq!(describing("https://doi.org/10.5281/zenodo.1"), canonical);
    }

    #[test]
    fn a_blank_node_has_no_iri_to_share() {
        let summary = derive(r#"[] a <urn:Thing> ; <http://purl.org/dc/terms/title> "Anon" ."#);
        assert_eq!(summary.title.as_deref(), Some("Anon"));
        assert_eq!(summary.subject_iri, None);
    }

    #[test]
    fn a_referenced_node_is_not_mistaken_for_the_resource() {
        // The publisher is typed and has a name, but the dataset points at it.
        assert_eq!(derive(DATASET).title.as_deref(), Some("Cohort"));
    }

    #[test]
    fn search_text_holds_every_literal_and_no_iris() {
        let text = derive(DATASET).search_text;
        assert!(text.contains("Health-RI"));
        assert!(text.contains("A longitudinal cohort."));
        assert!(!text.contains("urn:publisher"));
    }

    #[test]
    fn falls_back_through_the_label_properties() {
        let summary = derive(
            r#"@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
               <urn:x> a <urn:Thing> ; rdfs:label "Just a label" ."#,
        );
        assert_eq!(summary.title.as_deref(), Some("Just a label"));
    }

    #[test]
    fn an_unparsable_document_has_an_empty_summary() {
        assert_eq!(derive("this is not turtle"), DerivedSummary::default());
    }

    #[test]
    fn like_patterns_escape_wildcards() {
        assert_eq!(like_pattern("50%_a"), "%50\\%\\_a%");
    }

    #[test]
    fn the_snippet_skips_the_title_and_centres_on_the_match() {
        let text = "Cohort\nA longitudinal cohort.\nCollected during the pandemic of 2020";
        let found = snippet(text, "PANDEMIC", Some("Cohort"), None).expect("a match");
        assert!(found.contains("pandemic"));
        assert_eq!(snippet(text, "nothing", Some("Cohort"), None), None);
    }
}
