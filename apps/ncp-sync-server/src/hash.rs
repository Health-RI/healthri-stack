//! A content hash of an RDF document that only changes when its graph does.
//!
//! The same dataset can be serialised with different blank-node labels, triple order, prefixes
//! or whitespace from one request to the next. Hashing the RDFC-1.0 canonical form instead of
//! the text means none of that counts as a change, so an unchanged dataset is never resent.

use oxigraph::io::{RdfFormat, RdfParser};
use oxigraph::model::Triple;
use oxrdf::Graph;
use oxrdf::graph::{CanonicalizationAlgorithm, CanonicalizationHashAlgorithm};
use sha2::{Digest, Sha256};

/// Prefix naming the hash function, so a later change of function can't be mistaken for a
/// change of content in hashes already stored.
const PREFIX: &str = "sha256:";

#[derive(Debug, thiserror::Error)]
#[error("the dataset is not valid Turtle")]
pub struct InvalidTurtle(#[source] oxigraph::io::RdfSyntaxError);

/// The canonical content hash of a Turtle document, as `sha256:<hex>`.
///
/// # Errors
///
/// Fails if `turtle` doesn't parse.
pub fn canonical_hash(turtle: &str) -> Result<String, InvalidTurtle> {
    let mut graph = Graph::new();
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(turtle.as_bytes()) {
        let quad = quad.map_err(InvalidTurtle)?;
        graph.insert(&Triple::new(quad.subject, quad.predicate, quad.object));
    }
    graph.canonicalize(CanonicalizationAlgorithm::Rdfc10 {
        hash_algorithm: CanonicalizationHashAlgorithm::Sha256,
    });
    // RDFC-1.0 fixes the labels, not an order; sort the lines for a deterministic hash.
    let mut lines: Vec<String> = graph.iter().map(|triple| triple.to_string()).collect();
    lines.sort_unstable();
    let mut hasher = Sha256::new();
    hasher.update(lines.join("\n"));
    Ok(format!("{PREFIX}{:x}", hasher.finalize()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const DATASET: &str = r#"
        @prefix dcat: <http://www.w3.org/ns/dcat#> .
        @prefix dct: <http://purl.org/dc/terms/> .
        <https://example.org/d1> a dcat:Dataset ;
            dct:title "Title"@en ;
            dct:publisher [ dct:title "Publisher" ] .
    "#;

    #[test]
    fn formatting_blank_node_labels_and_order_do_not_change_the_hash() {
        let reformatted = r#"
            <https://example.org/d1> <http://purl.org/dc/terms/publisher> _:someLabel .
            _:someLabel <http://purl.org/dc/terms/title> "Publisher" .
            <https://example.org/d1> <http://purl.org/dc/terms/title> "Title"@en .
            <https://example.org/d1> a <http://www.w3.org/ns/dcat#Dataset> .
        "#;
        assert_eq!(
            canonical_hash(DATASET).unwrap(),
            canonical_hash(reformatted).unwrap()
        );
    }

    #[test]
    fn a_changed_value_changes_the_hash() {
        let changed = DATASET.replace("\"Title\"@en", "\"Other title\"@en");
        assert_ne!(
            canonical_hash(DATASET).unwrap(),
            canonical_hash(&changed).unwrap()
        );
    }

    #[test]
    fn the_hash_names_its_function() {
        assert!(canonical_hash(DATASET).unwrap().starts_with(PREFIX));
    }

    #[test]
    fn invalid_turtle_is_an_error() {
        assert!(canonical_hash("<not turtle").is_err());
    }
}
