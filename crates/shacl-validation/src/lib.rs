//! SHACL validation of RDF data, isolated from any HTTP or persistence concerns.
//!
//! Wraps the [`shacl`] crate (part of the [rudof](https://github.com/rudof-project/rudof)
//! project) so callers only ever see Turtle text and this crate's own report types, never
//! `rudof`'s internal AST/IR/RDF types.

use std::collections::{BTreeSet, HashSet};
use std::io::Cursor;

use oxigraph::io::{RdfFormat, RdfParser, RdfSerializer};
use oxigraph::model::{NamedOrBlankNode, Term, Triple};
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
const SH_NODE: &str = "http://www.w3.org/ns/shacl#node";
const SH_PATH: &str = "http://www.w3.org/ns/shacl#path";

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

/// The classes a schema describes in place rather than as records of their own: every
/// `sh:targetClass` of a shape that some other shape reaches through `sh:node`.
///
/// `sh:node` means "the value is itself checked against this shape", the way a dataset's
/// publisher is described inside the dataset's own document. A property that only says
/// `sh:nodeKind sh:IRI` or `sh:class` points at something described elsewhere, so the class it
/// leads to is not listed here. Only shapes with a `sh:targetClass` are looked at; a shape with
/// none names no class.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if `shacl_turtle` isn't valid Turtle.
pub fn embedded_classes(shacl_turtle: &str) -> Result<Vec<String>, ShaclError> {
    let mut referenced_shapes: HashSet<NamedOrBlankNode> = HashSet::new();
    let mut shape_classes: Vec<(NamedOrBlankNode, String)> = Vec::new();
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(shacl_turtle.as_bytes()) {
        let quad = quad.map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        match (quad.predicate.as_str(), quad.object) {
            (SH_NODE, Term::NamedNode(shape)) => {
                referenced_shapes.insert(NamedOrBlankNode::NamedNode(shape));
            }
            (SH_NODE, Term::BlankNode(shape)) => {
                referenced_shapes.insert(NamedOrBlankNode::BlankNode(shape));
            }
            (SH_TARGET_CLASS, Term::NamedNode(class)) => {
                shape_classes.push((quad.subject, class.into_string()));
            }
            _ => {}
        }
    }
    let classes: BTreeSet<String> = shape_classes
        .into_iter()
        .filter(|(shape, _)| referenced_shapes.contains(shape))
        .map(|(_, class)| class)
        .collect();
    Ok(classes.into_iter().collect())
}

/// The properties a schema fills in place rather than by pointing at another record: every
/// `sh:path` IRI of a property shape that has a `sh:node`.
///
/// The companion of [`embedded_classes`] for the case where the embedded shape names no class of
/// its own (a `sh:node` that points at a shape with no `sh:targetClass`, or at none that is
/// defined): the property still says its value is described in place.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if `shacl_turtle` isn't valid Turtle.
pub fn embedded_paths(shacl_turtle: &str) -> Result<Vec<String>, ShaclError> {
    let mut with_node: HashSet<NamedOrBlankNode> = HashSet::new();
    let mut paths: Vec<(NamedOrBlankNode, String)> = Vec::new();
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(shacl_turtle.as_bytes()) {
        let quad = quad.map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        match (quad.predicate.as_str(), quad.object) {
            (SH_NODE, _) => {
                with_node.insert(quad.subject);
            }
            (SH_PATH, Term::NamedNode(path)) => paths.push((quad.subject, path.into_string())),
            _ => {}
        }
    }
    let embedded: BTreeSet<String> = paths
        .into_iter()
        .filter(|(shape, _)| with_node.contains(shape))
        .map(|(_, path)| path)
        .collect();
    Ok(embedded.into_iter().collect())
}

/// Parses `shacl_turtle` and canonicalizes its blank node labels via RDFC-1.0, returning each
/// resulting triple serialized on its own line. Shared groundwork for [`canonical_hash`] and
/// [`diff`] — both need the same graph-isomorphism-invariant representation, one to hash it, the
/// other to line-diff it.
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if `shacl_turtle` isn't valid Turtle.
fn canonical_lines(shacl_turtle: &str) -> Result<BTreeSet<String>, ShaclError> {
    let mut graph = RdfGraph::new();
    for quad in RdfParser::from_format(RdfFormat::Turtle).for_slice(shacl_turtle.as_bytes()) {
        let quad = quad.map_err(|error| ShaclError::InvalidShapesGraph(error.to_string()))?;
        graph.insert(&Triple::new(quad.subject, quad.predicate, quad.object));
    }

    graph.canonicalize(CanonicalizationAlgorithm::Rdfc10 {
        hash_algorithm: CanonicalizationHashAlgorithm::Sha256,
    });

    // A `BTreeSet` rather than the plain sorted `Vec` a hash alone would need: `diff` below reads
    // this as a set (RDFC-1.0 only defines canonical *labeling*, not a serialization order, so
    // there's no ordering to preserve beyond "sorted, for a deterministic join"), and Graph is
    // already triple-deduplicated, so no information is lost going through a set.
    Ok(graph.iter().map(|triple| triple.to_string()).collect())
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
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if `shacl_turtle` isn't valid Turtle.
pub fn canonical_hash(shacl_turtle: &str) -> Result<String, ShaclError> {
    let lines = canonical_lines(shacl_turtle)?;
    let mut hasher = Sha256::new();
    hasher.update(lines.into_iter().collect::<Vec<_>>().join("\n"));
    Ok(format!("sha256:{:x}", hasher.finalize()))
}

/// A canonicalized triple present in one graph but not the other, from [`diff`].
#[derive(Debug, Serialize, ToSchema)]
pub struct GraphDiff {
    /// Canonical triple lines present in `to` but not `from`.
    pub added: Vec<String>,
    /// Canonical triple lines present in `from` but not `to`.
    pub removed: Vec<String>,
}

/// A structural diff between two SHACL (or any RDF) Turtle documents.
///
/// Invariant to the same things [`canonical_hash`] is: whitespace, comments, prefix choice,
/// triple order, and blank node labeling *within each document*. Each line is one canonicalized
/// triple — the same representation `canonical_hash` hashes, just diffed instead of hashed.
///
/// <div class="warning">
///
/// RDFC-1.0 canonicalizes blank node labels *within a single graph*, not *across* two separately
/// canonicalized graphs — it gives no guarantee that "the same" blank node (structurally
/// unchanged) keeps the same canonical label between `from` and `to` if the graph around it
/// changed elsewhere. SHACL leans on blank nodes heavily for nested constraints
/// (`sh:property [ ... ]`), so a small, localized edit near one blank-node-rooted shape can shift
/// canonical labels for *other*, otherwise-unchanged blank-node shapes too, making them appear as
/// a coincidental removed+added pair here rather than not showing up at all. Diffs are precise
/// for triples anchored on IRI-named shapes/properties (the common case: `ex:PersonShape a
/// sh:NodeShape`, `sh:targetClass`, etc.), and coarser for deeply nested blank-node constraint
/// trees.
///
/// </div>
///
/// # Errors
///
/// Returns [`ShaclError::InvalidShapesGraph`] if either document isn't valid Turtle.
pub fn diff(from_turtle: &str, to_turtle: &str) -> Result<GraphDiff, ShaclError> {
    let from = canonical_lines(from_turtle)?;
    let to = canonical_lines(to_turtle)?;
    Ok(GraphDiff {
        added: to.difference(&from).cloned().collect(),
        removed: from.difference(&to).cloned().collect(),
    })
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
    fn embedded_classes_are_those_reached_through_sh_node_only() {
        let shapes = r"
            @prefix ex: <http://example.org/> .
            @prefix sh: <http://www.w3.org/ns/shacl#> .

            ex:DatasetShape a sh:NodeShape ; sh:targetClass ex:Dataset ;
                sh:property [ sh:path ex:publisher ; sh:node ex:AgentShape ] ,
                            [ sh:path ex:distribution ; sh:nodeKind sh:IRI ] ,
                            [ sh:path ex:service ; sh:class ex:Service ] .
            ex:AgentShape a sh:NodeShape ; sh:targetClass ex:Agent .
            ex:DistributionShape a sh:NodeShape ; sh:targetClass ex:Distribution .
            ex:ServiceShape a sh:NodeShape ; sh:targetClass ex:Service .
        ";
        assert_eq!(
            embedded_classes(shapes).expect("shapes parse"),
            vec!["http://example.org/Agent".to_owned()]
        );
    }

    #[test]
    fn a_schema_with_no_sh_node_embeds_nothing() {
        assert!(
            embedded_classes(PERSON_SHAPE)
                .expect("shapes parse")
                .is_empty()
        );
    }

    #[test]
    fn embedded_paths_are_the_properties_whose_shape_has_a_sh_node() {
        let shapes = r"
            @prefix ex: <http://example.org/> .
            @prefix sh: <http://www.w3.org/ns/shacl#> .

            ex:DatasetShape a sh:NodeShape ; sh:targetClass ex:Dataset ;
                sh:property ex:publisherProperty , ex:distributionProperty .
            ex:publisherProperty sh:path ex:publisher ; sh:node ex:NotDefinedAnywhere .
            ex:distributionProperty sh:path ex:distribution ; sh:nodeKind sh:IRI .
        ";
        assert_eq!(
            embedded_paths(shapes).expect("shapes parse"),
            vec!["http://example.org/publisher".to_owned()]
        );
    }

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
    fn diff_is_empty_for_isomorphic_documents() {
        let compact = r#"@prefix ex:<http://example.org/>.ex:a ex:p "1"."#;
        let spread = r#"
            @prefix ex: <http://example.org/> .
            ex:a ex:p "1" .
        "#;

        let result = diff(compact, spread).expect("both documents parse");
        assert!(result.added.is_empty());
        assert!(result.removed.is_empty());
    }

    #[test]
    fn diff_reports_an_added_triple_on_an_iri_named_subject() {
        let before = r#"@prefix ex: <http://example.org/> . ex:a ex:p "1" ."#;
        let after = r#"
            @prefix ex: <http://example.org/> .
            ex:a ex:p "1" ;
                 ex:q "2" .
        "#;

        let result = diff(before, after).expect("both documents parse");
        assert_eq!(result.removed, Vec::<String>::new());
        assert_eq!(result.added.len(), 1);
        assert!(result.added[0].contains("\"2\""));
    }

    #[test]
    fn diff_reports_a_removed_triple_on_an_iri_named_subject() {
        let before = r#"
            @prefix ex: <http://example.org/> .
            ex:a ex:p "1" ;
                 ex:q "2" .
        "#;
        let after = r#"@prefix ex: <http://example.org/> . ex:a ex:p "1" ."#;

        let result = diff(before, after).expect("both documents parse");
        assert_eq!(result.added, Vec::<String>::new());
        assert_eq!(result.removed.len(), 1);
        assert!(result.removed[0].contains("\"2\""));
    }

    /// A single blank-node property shape, isolated (only one blank node in the whole graph):
    /// adding an unrelated IRI-named shape elsewhere shouldn't perturb its canonical label, since
    /// there's no other blank node to tie-break against.
    #[test]
    fn diff_of_isolated_blank_node_shape_is_precise_when_unrelated_shapes_are_added() {
        let before = r"
            @prefix ex: <http://example.org/> .
            @prefix sh: <http://www.w3.org/ns/shacl#> .
            @prefix dct: <http://purl.org/dc/terms/> .

            ex:PersonShape a sh:NodeShape ;
                sh:targetClass ex:Person ;
                sh:property [ sh:path dct:title ; sh:minCount 1 ] .
        ";
        let after = r"
            @prefix ex: <http://example.org/> .
            @prefix sh: <http://www.w3.org/ns/shacl#> .
            @prefix dct: <http://purl.org/dc/terms/> .

            ex:PersonShape a sh:NodeShape ;
                sh:targetClass ex:Person ;
                sh:property [ sh:path dct:title ; sh:minCount 1 ] .

            ex:OrganizationShape a sh:NodeShape ;
                sh:targetClass ex:Organization .
        ";

        let result = diff(before, after).expect("both documents parse");
        assert_eq!(result.removed, Vec::<String>::new());
        // Exactly the new shape's two triples - the untouched PersonShape property blank node
        // doesn't show up as spurious churn.
        assert_eq!(result.added.len(), 2);
    }

    /// The documented coarse case: several *structurally similar* blank-node property shapes
    /// (differing only in their `sh:path`) under the same subject. Editing just one of them can
    /// still perturb RDFC-1.0's canonical labeling/tie-breaking for the *other*, untouched ones,
    /// since their relative identity depends on their shared neighborhood, not just their own
    /// content. This test asserts the diff stays *correct* (a superset containing the real edit)
    /// even when it isn't minimal, and documents the actual amount of churn observed today rather
    /// than an assumed one.
    #[test]
    fn diff_of_similar_sibling_blank_node_shapes_may_show_extra_churn() {
        let before = r"
            @prefix ex: <http://example.org/> .
            @prefix sh: <http://www.w3.org/ns/shacl#> .
            @prefix dct: <http://purl.org/dc/terms/> .

            ex:DatasetShape a sh:NodeShape ;
                sh:targetClass ex:Dataset ;
                sh:property [ sh:path dct:title ; sh:minCount 1 ] ;
                sh:property [ sh:path dct:description ; sh:minCount 1 ] ;
                sh:property [ sh:path dct:publisher ; sh:minCount 1 ] .
        ";
        let after = r"
            @prefix ex: <http://example.org/> .
            @prefix sh: <http://www.w3.org/ns/shacl#> .
            @prefix dct: <http://purl.org/dc/terms/> .

            ex:DatasetShape a sh:NodeShape ;
                sh:targetClass ex:Dataset ;
                sh:property [ sh:path dct:title ; sh:minCount 1 ] ;
                sh:property [ sh:path dct:description ; sh:minCount 2 ] ;
                sh:property [ sh:path dct:publisher ; sh:minCount 1 ] .
        ";

        let result = diff(before, after).expect("both documents parse");
        // The real edit (dct:description's sh:minCount 1 -> 2) must always be present - "2" as a
        // sh:minCount value never appears anywhere in `before`, so this is unambiguous.
        assert!(
            result
                .added
                .iter()
                .any(|line| line.contains("shacl#minCount") && line.contains("\"2\""))
        );
        // Exactly how much of the other two (untouched) sibling shapes gets reported alongside it
        // is an implementation detail of RDFC-1.0's tie-breaking amongst structurally-similar
        // blank nodes, not a guarantee this crate makes - documenting what actually happens today
        // (as of this oxrdf version) rather than asserting an exact count either way.
        eprintln!(
            "sibling-blank-node diff churn: {} added, {} removed (of 3 sibling property shapes, \
             only 1 truly changed)",
            result.added.len(),
            result.removed.len()
        );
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
        // (see `rdf_negotiation::accepted_rdf_media_types`): a bare `application/json` is NOT
        // rejected here, it maps to JSON-LD, so the exclusion has to happen before this function
        // is ever called.
        let (_, content_type) = negotiate_rdf(PERSON_SHAPE, &["application/json"])
            .expect("application/json is recognized as json-ld")
            .expect("reserializing to json-ld succeeds");
        assert!(content_type.contains("json"));
    }
}
