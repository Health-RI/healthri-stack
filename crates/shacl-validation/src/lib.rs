//! SHACL validation of RDF data, isolated from any HTTP or persistence concerns.
//!
//! Wraps the [`shacl`] crate (part of the [rudof](https://github.com/rudof-project/rudof)
//! project) so callers only ever see Turtle text and this crate's own report types, never
//! `rudof`'s internal AST/IR/RDF types.

use std::collections::BTreeSet;
use std::io::Cursor;

use oxigraph::io::{RdfFormat, RdfParser, RdfSerializer};
use oxigraph::model::{Term, Triple};
use oxigraph::store::Store;
use oxrdf::Graph as RdfGraph;
use oxrdf::graph::{CanonicalizationAlgorithm, CanonicalizationHashAlgorithm};
use rudof_rdf::rdf_core::RDFFormat as RudofRdfFormat;
use rudof_rdf::rdf_impl::{OxigraphInMemory, ReaderMode};
use serde::Serialize;
use sha2::{Digest, Sha256};
use shacl::ir::IRSchema;
use shacl::validator::ShaclValidationMode;
use shacl::validator::processor::{GraphValidation, ShaclProcessor};
use shacl::validator::store::{Graph, ShaclDataManager};
use utoipa::ToSchema;

const SH_TARGET_CLASS: &str = "http://www.w3.org/ns/shacl#targetClass";

#[derive(Debug, thiserror::Error)]
pub enum ShaclError {
    #[error("invalid shapes graph: {0}")]
    InvalidShapesGraph(String),
    #[error("invalid data graph: {0}")]
    InvalidDataGraph(String),
    /// Distinct from the two variants above: this is about reserializing an already-stored
    /// document into a different RDF format (see [`negotiate_rdf`]), not about SHACL shapes or
    /// data validation specifically — the document may be either kind.
    #[error("invalid RDF document: {0}")]
    InvalidRdf(String),
}

#[derive(Debug, Serialize, ToSchema)]
pub struct Violation {
    pub focus_node: String,
    pub result_path: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ValidationReport {
    pub conforms: bool,
    pub violations: Vec<Violation>,
}

/// A compiled SHACL shapes graph, ready to validate one or more data graphs against.
#[derive(Debug)]
pub struct ShaclValidator {
    schema: IRSchema,
}

impl ShaclValidator {
    /// # Errors
    ///
    /// Returns [`ShaclError::InvalidShapesGraph`] if `shapes_turtle` isn't valid Turtle or
    /// doesn't parse as a SHACL shapes graph.
    pub fn from_turtle(shapes_turtle: &str) -> Result<Self, ShaclError> {
        let schema = ShaclDataManager::load(
            &mut Cursor::new(shapes_turtle.as_bytes()),
            "shapes",
            &RudofRdfFormat::Turtle,
            None,
        )
        .map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        Ok(Self { schema })
    }

    /// # Errors
    ///
    /// Returns [`ShaclError::InvalidDataGraph`] if `data_turtle` isn't valid Turtle, or if the
    /// native SHACL engine fails to run against it.
    pub fn validate_turtle(&self, data_turtle: &str) -> Result<ValidationReport, ShaclError> {
        let data = OxigraphInMemory::from_reader(
            &mut Cursor::new(data_turtle.as_bytes()),
            "data",
            &RudofRdfFormat::Turtle,
            None,
            &ReaderMode::default(),
        )
        .map_err(|error| ShaclError::InvalidDataGraph(error.to_string()))?;

        let mut validation = GraphValidation::from(Graph::from(data));
        let report = validation
            .validate(&self.schema, &ShaclValidationMode::Native)
            .map_err(|error| ShaclError::InvalidDataGraph(error.to_string()))?;

        Ok(ValidationReport {
            conforms: report.conforms(),
            violations: report
                .results()
                .iter()
                .map(|result| Violation {
                    focus_node: result.focus_node().to_string(),
                    result_path: result.path().map(std::string::ToString::to_string),
                    message: result.message().messages().values().next().cloned(),
                })
                .collect(),
        })
    }
}

/// Extracts every distinct `sh:targetClass` object IRI declared in `shacl_turtle`.
///
/// A flat triple filter, not a join, so this streams the parser directly rather than loading
/// into a `Store`/SPARQL engine. Simplification vs. the reference FAIR Data Point implementation:
/// this collects every `sh:targetClass` object in the graph, without its "is this the root node
/// of the target class" filtering nuance.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if `shacl_turtle` isn't valid Turtle.
pub fn target_classes(shacl_turtle: &str) -> Result<Vec<String>, ShaclError> {
    let mut classes = BTreeSet::new();
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(shacl_turtle.as_bytes()) {
        let quad = quad.map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        if quad.predicate.as_str() == SH_TARGET_CLASS
            && let Term::NamedNode(class) = quad.object
        {
            classes.insert(class.into_string());
        }
    }
    Ok(classes.into_iter().collect())
}

/// A structure-invariant content hash of `shacl_turtle`'s RDF graph.
///
/// Computed via [RDF Dataset Canonicalization](https://www.w3.org/TR/rdf-canon/) (RDFC-1.0), so
/// it depends only on the graph's actual triples: invariant to whitespace, comments, prefix
/// choice, triple order, and blank node labeling. Two SHACL documents that are graph-isomorphic
/// — the same shapes, however they happen to be formatted — always hash identically, which is
/// what lets two FAIR Data Points compare their configured schemas for true equality instead of
/// diffing raw text. The result is formatted as `sha256:<hex>`.
///
/// RDFC-1.0 itself only defines a canonical *labeling* for blank nodes, not a serialization
/// order for the resulting triples (`oxrdf`'s in-memory `Graph` has no stable iteration order)
/// — so after canonicalizing, each triple is serialized independently and the resulting lines
/// are sorted before hashing, giving a fully deterministic byte string either way.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if `shacl_turtle` isn't valid Turtle.
pub fn canonical_hash(shacl_turtle: &str) -> Result<String, ShaclError> {
    let mut graph = RdfGraph::new();
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(shacl_turtle.as_bytes()) {
        let quad = quad.map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        graph.insert(&Triple::new(quad.subject, quad.predicate, quad.object));
    }

    graph.canonicalize(CanonicalizationAlgorithm::Rdfc10 {
        hash_algorithm: CanonicalizationHashAlgorithm::Sha256,
    });

    let mut lines: Vec<String> = graph.iter().map(|triple| triple.to_string()).collect();
    lines.sort_unstable();

    let mut hasher = Sha256::new();
    hasher.update(lines.join("\n"));
    Ok(format!("sha256:{:x}", hasher.finalize()))
}

/// Merges several SHACL (or any RDF) Turtle documents into one.
///
/// Loads each into the same in-memory store and serializes the union back out. A plain
/// triple-level union, mirroring the reference implementation's own composition semantics (no
/// conflict resolution).
///
/// Each document is loaded via a separate `Store::load_from_slice` call, which oxigraph renames
/// blank nodes on internally — so blank nodes from separate documents are kept distinct rather
/// than aliased together, even if two documents both happen to use e.g. `_:b0`.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if any document isn't valid Turtle, or on an
/// underlying storage failure.
pub fn merge_turtle(documents: &[&str]) -> Result<String, ShaclError> {
    let store = Store::new().map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
    for document in documents {
        store
            .load_from_slice(
                RdfParser::from_format(RdfFormat::Turtle),
                document.as_bytes(),
            )
            .map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
    }

    let mut writer = RdfSerializer::from_format(RdfFormat::Turtle).for_writer(Vec::new());
    for quad in &store {
        let quad = quad.map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        let triple = Triple::new(quad.subject, quad.predicate, quad.object);
        writer
            .serialize_triple(&triple)
            .map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
    }
    let bytes = writer
        .finish()
        .map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
    String::from_utf8(bytes).map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))
}

/// Recognizes an RDF serialization format from a client's accepted media types (an ordered list,
/// most preferred first) and, if one matches, reserializes `turtle` into it.
///
/// Returns `None` if nothing in the list is a recognized RDF format, so the caller can fall back
/// to its own JSON representation instead. Turtle itself is special-cased to return `turtle`'s
/// own bytes verbatim rather than round-tripping through a parse+reserialize, so already-stored
/// formatting is preserved exactly and existing Turtle-only clients see no change in output.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidRdf`] if `turtle` unexpectedly fails to reparse — a server-side
/// invariant violation (the document was already validated as parseable Turtle when it was
/// stored), not a client input error.
#[must_use]
pub fn negotiate_rdf(
    turtle: &str,
    accepted_media_types: &[&str],
) -> Option<Result<(Vec<u8>, &'static str), ShaclError>> {
    let format = accepted_media_types
        .iter()
        .find_map(|media_type| RdfFormat::from_media_type(media_type))?;

    if format == RdfFormat::Turtle {
        return Some(Ok((
            turtle.as_bytes().to_vec(),
            RdfFormat::Turtle.media_type(),
        )));
    }

    Some(reserialize(turtle, format))
}

fn reserialize(turtle: &str, format: RdfFormat) -> Result<(Vec<u8>, &'static str), ShaclError> {
    let mut writer = RdfSerializer::from_format(format).for_writer(Vec::new());
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(turtle.as_bytes()) {
        let quad = quad.map_err(|error| ShaclError::InvalidRdf(error.to_string()))?;
        let triple = Triple::new(quad.subject, quad.predicate, quad.object);
        writer
            .serialize_triple(&triple)
            .map_err(|error| ShaclError::InvalidRdf(error.to_string()))?;
    }
    let bytes = writer
        .finish()
        .map_err(|error| ShaclError::InvalidRdf(error.to_string()))?;
    Ok((bytes, format.media_type()))
}

// Test setup failures should panic rather than be handled, so `expect` on known-good
// fixtures is intentional here rather than a lapse the production-code lint should flag.
#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    const PERSON_SHAPE: &str = r"
        @prefix ex: <http://example.org/> .
        @prefix sh: <http://www.w3.org/ns/shacl#> .
        @prefix foaf: <http://xmlns.com/foaf/0.1/> .
        @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

        ex:PersonShape
            a sh:NodeShape ;
            sh:targetClass ex:Person ;
            sh:property [
                sh:path foaf:name ;
                sh:datatype xsd:string ;
                sh:minCount 1 ;
            ] .
    ";

    #[test]
    fn conforming_data_has_no_violations() {
        let validator = ShaclValidator::from_turtle(PERSON_SHAPE).expect("shapes graph parses");
        let data = r#"
            @prefix ex: <http://example.org/> .
            @prefix foaf: <http://xmlns.com/foaf/0.1/> .

            ex:alice a ex:Person ; foaf:name "Alice" .
        "#;

        let report = validator.validate_turtle(data).expect("data graph parses");
        assert!(report.conforms);
        assert!(report.violations.is_empty());
    }

    #[test]
    fn missing_required_property_is_reported() {
        let validator = ShaclValidator::from_turtle(PERSON_SHAPE).expect("shapes graph parses");
        let data = r"
            @prefix ex: <http://example.org/> .

            ex:bob a ex:Person .
        ";

        let report = validator.validate_turtle(data).expect("data graph parses");
        assert!(!report.conforms);
        assert_eq!(report.violations.len(), 1);
        assert!(report.violations[0].focus_node.contains("bob"));
    }

    #[test]
    fn target_classes_extracts_declared_classes() {
        let classes = target_classes(PERSON_SHAPE).expect("shape parses");
        assert_eq!(classes, vec!["http://example.org/Person".to_owned()]);
    }

    #[test]
    fn merge_turtle_unions_triples_from_both_documents() {
        let doc_a = r#"@prefix ex: <http://example.org/> . ex:a ex:p "1" ."#;
        let doc_b = r#"@prefix ex: <http://example.org/> . ex:b ex:p "2" ."#;

        let merged = merge_turtle(&[doc_a, doc_b]).expect("merge succeeds");

        assert!(merged.contains('1'));
        assert!(merged.contains('2'));
    }

    #[test]
    fn merge_turtle_keeps_blank_nodes_from_different_documents_distinct() {
        let doc_a = r#"@prefix ex: <http://example.org/> . _:b0 ex:p "A" ."#;
        let doc_b = r#"@prefix ex: <http://example.org/> . _:b0 ex:p "B" ."#;

        let merged = merge_turtle(&[doc_a, doc_b]).expect("merge succeeds");

        let mut subjects = std::collections::HashSet::new();
        for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(merged.as_bytes()) {
            subjects.insert(quad.expect("merged turtle parses").subject);
        }
        assert_eq!(
            subjects.len(),
            2,
            "blank nodes from separate documents must stay distinct after merging, not alias \
             onto one node"
        );
    }

    #[test]
    fn canonical_hash_is_stable_under_whitespace_and_prefix_changes() {
        let compact = r#"@prefix ex:<http://example.org/>.ex:a ex:p "1".ex:a ex:q "2"."#;
        let spread = r#"
            @prefix ex: <http://example.org/> .

            ex:a
                ex:p "1" ;
                ex:q "2" .
        "#;

        assert_eq!(
            canonical_hash(compact).expect("compact form parses"),
            canonical_hash(spread).expect("spread form parses"),
        );
    }

    #[test]
    fn canonical_hash_is_stable_under_triple_reordering() {
        let first = r#"
            @prefix ex: <http://example.org/> .
            ex:a ex:p "1" .
            ex:b ex:p "2" .
        "#;
        let reordered = r#"
            @prefix ex: <http://example.org/> .
            ex:b ex:p "2" .
            ex:a ex:p "1" .
        "#;

        assert_eq!(
            canonical_hash(first).expect("first order parses"),
            canonical_hash(reordered).expect("reordered form parses"),
        );
    }

    #[test]
    fn canonical_hash_is_stable_under_blank_node_relabeling() {
        let labeled_b0 = r#"
            @prefix ex: <http://example.org/> .
            ex:a ex:p _:b0 .
            _:b0 ex:q "1" .
        "#;
        let labeled_x = r#"
            @prefix ex: <http://example.org/> .
            ex:a ex:p _:x .
            _:x ex:q "1" .
        "#;

        assert_eq!(
            canonical_hash(labeled_b0).expect("first labeling parses"),
            canonical_hash(labeled_x).expect("second labeling parses"),
        );
    }

    #[test]
    fn canonical_hash_differs_for_different_shapes() {
        let doc_a = r#"@prefix ex: <http://example.org/> . ex:a ex:p "1" ."#;
        let doc_b = r#"@prefix ex: <http://example.org/> . ex:a ex:p "2" ."#;

        assert_ne!(
            canonical_hash(doc_a).expect("first document parses"),
            canonical_hash(doc_b).expect("second document parses"),
        );
    }

    #[test]
    fn canonical_hash_is_prefixed_with_algorithm_name() {
        let hash = canonical_hash(PERSON_SHAPE).expect("shape parses");
        assert!(hash.starts_with("sha256:"));
    }

    #[test]
    fn negotiate_rdf_returns_none_when_nothing_accepted_is_recognized() {
        assert!(negotiate_rdf(PERSON_SHAPE, &["text/html", "*/*"]).is_none());
    }

    #[test]
    fn negotiate_rdf_returns_turtle_bytes_verbatim() {
        let (body, content_type) = negotiate_rdf(PERSON_SHAPE, &["text/turtle"])
            .expect("turtle is recognized")
            .expect("reserializing to turtle succeeds");
        assert_eq!(content_type, "text/turtle");
        assert_eq!(body, PERSON_SHAPE.as_bytes());
    }

    #[test]
    fn negotiate_rdf_reserializes_to_ntriples() {
        let (body, content_type) = negotiate_rdf(PERSON_SHAPE, &["application/n-triples"])
            .expect("n-triples is recognized")
            .expect("reserializing to n-triples succeeds");
        assert_eq!(content_type, "application/n-triples");
        let body = String::from_utf8(body).expect("valid utf8");
        assert!(body.contains("http://www.w3.org/ns/shacl#targetClass"));
    }

    #[test]
    fn negotiate_rdf_skips_unrecognized_preferences_and_uses_the_first_recognized_one() {
        let (_, content_type) = negotiate_rdf(
            PERSON_SHAPE,
            &["application/x-nonsense", "application/rdf+xml"],
        )
        .expect("rdf+xml is recognized")
        .expect("reserializing to rdf+xml succeeds");
        assert_eq!(content_type, "application/rdf+xml");
    }

    #[test]
    fn negotiate_rdf_treats_bare_application_json_as_json_ld() {
        // Confirms the underlying oxigraph behavior the app layer must explicitly carve out
        // (see `rdf_response::accepted_rdf_media_types`): a bare `application/json` is NOT
        // rejected here, it maps to JSON-LD, so the exclusion has to happen before this function
        // is ever called.
        let (_, content_type) = negotiate_rdf(PERSON_SHAPE, &["application/json"])
            .expect("application/json is recognized as json-ld")
            .expect("reserializing to json-ld succeeds");
        assert!(content_type.contains("json"));
    }
}
