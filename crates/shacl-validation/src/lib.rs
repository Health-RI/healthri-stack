//! SHACL validation of RDF data, isolated from any HTTP or persistence concerns.
//!
//! Wraps the [`shacl`] crate (part of the [rudof](https://github.com/rudof-project/rudof)
//! project) so callers only ever see Turtle text and this crate's own report types, never
//! `rudof`'s internal AST/IR/RDF types.

use std::io::Cursor;

use rudof_rdf::rdf_core::RDFFormat;
use rudof_rdf::rdf_impl::{OxigraphInMemory, ReaderMode};
use serde::Serialize;
use shacl::ir::IRSchema;
use shacl::validator::ShaclValidationMode;
use shacl::validator::processor::{GraphValidation, ShaclProcessor};
use shacl::validator::store::{Graph, ShaclDataManager};

#[derive(Debug, thiserror::Error)]
pub enum ShaclError {
    #[error("invalid shapes graph: {0}")]
    InvalidShapesGraph(String),
    #[error("invalid data graph: {0}")]
    InvalidDataGraph(String),
}

#[derive(Debug, Serialize)]
pub struct Violation {
    pub focus_node: String,
    pub result_path: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Serialize)]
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
            &RDFFormat::Turtle,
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
            &RDFFormat::Turtle,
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
}
