//! Splitting one Turtle file that describes many records into one document per record.
//!
//! Pure functions from text to text, with no schema, database or HTTP in sight: the caller says
//! which classes make a node a record and which properties hold a part in place
//! (`resource_import` derives both from the schemas), and this module finds the records and carves
//! the file up around them.
//!
//! - A **record** is a node typed with one of the record classes that says something beyond its
//!   type, and that no embedding property points at. A blank node counts only when nothing points
//!   at it: a referenced blank node is something another node owns.
//! - Its **parts** are the nodes it reaches through its properties that are not records
//!   themselves, and are described in the file: a publisher, a contact point, a theme concept.
//!   They are copied into the record's document, so a part shared by several records ends up in
//!   each of them and every record stands on its own.
//! - A link to **another record** stays a link: the triple is kept, the other record is not
//!   followed.
//!
//! The first triples of a record's document are the record's own, so the summary derived from
//! the document (`resource_summary`) lands on the record and not on one of its parts.

use std::collections::{BTreeSet, HashMap, HashSet};

use oxigraph::io::{RdfFormat, RdfParser, RdfSerializer};
use oxigraph::model::{NamedOrBlankNode, Term, Triple};
use serde::Serialize;
use utoipa::ToSchema;

const RDF_TYPE: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/// The key a record without an IRI is addressed by: its position among the file's records.
const BLANK_KEY_PREFIX: &str = "#";

#[derive(Debug, thiserror::Error)]
pub enum SplitError {
    #[error("This file is not valid Turtle: {0}")]
    InvalidTurtle(String),
    #[error("could not write a record out as Turtle: {0}")]
    Serialize(String),
}

/// What makes a node a record, as the schemas define it.
#[derive(Debug, Clone, Default)]
pub struct RecordRules {
    /// Classes a node must have one of to be a record.
    pub record_classes: HashSet<String>,
    /// Properties whose value is described in place: a node they point at is a part, whatever its
    /// class.
    pub embedded_predicates: HashSet<String>,
}

impl RecordRules {
    /// The rules a set of schemas (as SHACL documents) define: the classes they target, less those
    /// any of them embeds through `sh:node` (a class the schemas describe inside another record),
    /// and the properties any of them fills in place.
    ///
    /// # Errors
    ///
    /// Returns the parse error of the first document that is not valid Turtle.
    pub fn from_schemas<'a>(
        documents: impl IntoIterator<Item = &'a str>,
    ) -> Result<Self, shacl_validation::ShaclError> {
        let mut targeted: HashSet<String> = HashSet::new();
        let mut embedded: HashSet<String> = HashSet::new();
        let mut embedded_predicates: HashSet<String> = HashSet::new();
        for document in documents {
            targeted.extend(shacl_validation::target_classes(document)?);
            embedded.extend(shacl_validation::embedded_classes(document)?);
            embedded_predicates.extend(shacl_validation::embedded_paths(document)?);
        }
        Ok(Self {
            record_classes: targeted.difference(&embedded).cloned().collect(),
            embedded_predicates,
        })
    }
}

/// How many parts of one class a record (or the file's leftovers) holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct PartCount {
    /// The part's `rdf:type`, absent for a node with none.
    pub class: Option<String>,
    pub count: usize,
}

#[derive(Debug, Clone)]
pub struct SplitRecord {
    /// What addresses the record in a request: its IRI, or `#<n>` for a node with none.
    pub key: String,
    /// The record's `rdf:type` IRIs.
    pub types: Vec<String>,
    /// The record and its parts as a Turtle document of its own.
    pub document: String,
    /// `document` with the types of the records it links to added, so a schema's `sh:class` check
    /// on a link finds a node of that class. Only for checking a record, never stored: the
    /// linked records are checked in their own documents.
    pub validation_document: String,
    /// The IRIs of the records the record links to, whose stand-ins `validation_document` holds.
    /// A problem a check reports about one of them belongs to that record, not to this one.
    pub linked_records: Vec<String>,
    pub parts: Vec<PartCount>,
    /// How many of its parts another record has a copy of too.
    pub shared_parts: usize,
}

#[derive(Debug, Clone)]
pub struct Split {
    pub records: Vec<SplitRecord>,
    /// Described nodes that no record reaches, so no record carries them.
    pub unused_parts: Vec<PartCount>,
}

/// Splits `turtle` into its records.
///
/// # Errors
///
/// Returns [`SplitError::InvalidTurtle`] when the text does not parse (the message carries the
/// parser's position) and [`SplitError::Serialize`] if a record cannot be written back out.
pub fn split(turtle: &str, rules: &RecordRules) -> Result<Split, SplitError> {
    let mut parser = RdfParser::from_format(RdfFormat::Turtle).for_slice(turtle.as_bytes());
    let mut seen: HashSet<Triple> = HashSet::new();
    let mut triples: Vec<Triple> = Vec::new();
    for quad in &mut parser {
        let triple =
            Triple::from(quad.map_err(|error| SplitError::InvalidTurtle(error.to_string()))?);
        if seen.insert(triple.clone()) {
            triples.push(triple);
        }
    }
    let prefixes: Vec<(String, String)> = parser
        .prefixes()
        .map(|(name, iri)| (name.to_owned(), iri.to_owned()))
        .collect();

    let graph = Graph::new(&triples);
    let roots = graph.record_roots(rules);
    let root_set: HashSet<&NamedOrBlankNode> = roots.iter().collect();

    let closures: Vec<Closure> = roots
        .iter()
        .map(|root| graph.closure(root, &root_set))
        .collect();

    let mut holders: HashMap<&NamedOrBlankNode, usize> = HashMap::new();
    for closure in &closures {
        for part in &closure.parts {
            *holders.entry(part).or_default() += 1;
        }
    }

    let mut blank_position = 0_usize;
    let mut records = Vec::with_capacity(roots.len());
    for (root, closure) in roots.iter().zip(&closures) {
        let key = match root {
            NamedOrBlankNode::NamedNode(node) => node.as_str().to_owned(),
            NamedOrBlankNode::BlankNode(_) => {
                blank_position += 1;
                format!("{BLANK_KEY_PREFIX}{blank_position}")
            }
        };
        let own: Vec<&Triple> = closure.triples.iter().map(|&i| &triples[i]).collect();
        let linked = graph.linked_records(root, closure, &root_set);
        let stand_ins: Vec<&Triple> = linked
            .iter()
            .flat_map(|node| graph.type_triples(node))
            .collect();
        let with_stand_ins: Vec<&Triple> = own.iter().chain(stand_ins.iter()).copied().collect();
        records.push(SplitRecord {
            key,
            types: graph.classes_of(root),
            document: write_turtle(&own, &prefixes)?,
            validation_document: write_turtle(&with_stand_ins, &prefixes)?,
            linked_records: linked
                .iter()
                .filter_map(|node| match node {
                    NamedOrBlankNode::NamedNode(named) => Some(named.as_str().to_owned()),
                    NamedOrBlankNode::BlankNode(_) => None,
                })
                .collect(),
            parts: graph.count_by_class(closure.parts.iter().copied()),
            shared_parts: closure
                .parts
                .iter()
                .filter(|part| holders.get(**part).copied().unwrap_or(0) > 1)
                .count(),
        });
    }

    let reached: HashSet<&NamedOrBlankNode> = closures
        .iter()
        .flat_map(|closure| closure.parts.iter().copied())
        .collect();
    let unused = graph
        .described
        .iter()
        .filter(|node| !root_set.contains(node) && !reached.contains(node));
    Ok(Split {
        records,
        unused_parts: graph.count_by_class(unused),
    })
}

/// The file's triples, indexed by subject.
struct Graph<'a> {
    triples: &'a [Triple],
    /// Every subject, in the order it first appears.
    described: Vec<NamedOrBlankNode>,
    by_subject: HashMap<&'a NamedOrBlankNode, Vec<usize>>,
    referenced: HashSet<&'a Term>,
}

/// One record's triples (as indexes into the file's, the record's own first) and its parts.
struct Closure<'a> {
    triples: Vec<usize>,
    parts: Vec<&'a NamedOrBlankNode>,
}

impl<'a> Graph<'a> {
    fn new(triples: &'a [Triple]) -> Self {
        let mut described = Vec::new();
        let mut by_subject: HashMap<&NamedOrBlankNode, Vec<usize>> = HashMap::new();
        for (index, triple) in triples.iter().enumerate() {
            let entry = by_subject.entry(&triple.subject).or_default();
            if entry.is_empty() {
                described.push(triple.subject.clone());
            }
            entry.push(index);
        }
        Self {
            triples,
            described,
            by_subject,
            referenced: triples.iter().map(|triple| &triple.object).collect(),
        }
    }

    fn classes_of(&self, node: &NamedOrBlankNode) -> Vec<String> {
        let mut classes: Vec<String> = Vec::new();
        for &index in self.by_subject.get(node).map_or(&[][..], Vec::as_slice) {
            let triple = &self.triples[index];
            if triple.predicate.as_str() == RDF_TYPE
                && let Term::NamedNode(class) = &triple.object
                && !classes.iter().any(|known| known == class.as_str())
            {
                classes.push(class.as_str().to_owned());
            }
        }
        classes
    }

    /// Whether `node` says something about itself beyond what it is.
    fn has_description(&self, node: &NamedOrBlankNode) -> bool {
        self.by_subject.get(node).is_some_and(|indexes| {
            indexes
                .iter()
                .any(|&index| self.triples[index].predicate.as_str() != RDF_TYPE)
        })
    }

    fn is_referenced(&self, node: &NamedOrBlankNode) -> bool {
        self.referenced.contains(&Term::from(node.clone()))
    }

    fn record_roots(&self, rules: &RecordRules) -> Vec<NamedOrBlankNode> {
        let embedded: HashSet<&Term> = self
            .triples
            .iter()
            .filter(|triple| {
                rules
                    .embedded_predicates
                    .contains(triple.predicate.as_str())
            })
            .map(|triple| &triple.object)
            .collect();
        self.described
            .iter()
            .filter(|node| {
                self.classes_of(node)
                    .iter()
                    .any(|class| rules.record_classes.contains(class))
                    && !embedded.contains(&Term::from((*node).clone()))
                    && self.has_description(node)
                    && (matches!(node, NamedOrBlankNode::NamedNode(_)) || !self.is_referenced(node))
            })
            .cloned()
            .collect()
    }

    /// Walks out from `root` through every described node that is not a record.
    fn closure(
        &'a self,
        root: &'a NamedOrBlankNode,
        records: &HashSet<&NamedOrBlankNode>,
    ) -> Closure<'a> {
        let mut visited: HashSet<&NamedOrBlankNode> = HashSet::from([root]);
        let mut order: Vec<&NamedOrBlankNode> = vec![root];
        let mut parts: Vec<&NamedOrBlankNode> = Vec::new();
        let mut triples: Vec<usize> = Vec::new();
        let mut next = 0;
        while let Some(&node) = order.get(next) {
            next += 1;
            for &index in &self.by_subject[node] {
                triples.push(index);
                let target = match &self.triples[index].object {
                    Term::NamedNode(named) => {
                        self.described_node(&NamedOrBlankNode::from(named.clone()))
                    }
                    Term::BlankNode(blank) => {
                        self.described_node(&NamedOrBlankNode::from(blank.clone()))
                    }
                    _ => None,
                };
                if let Some(target) = target
                    && !records.contains(target)
                    && visited.insert(target)
                {
                    order.push(target);
                    parts.push(target);
                }
            }
        }
        Closure { triples, parts }
    }

    /// The `rdf:type` triples of `node`.
    fn type_triples(&self, node: &NamedOrBlankNode) -> Vec<&'a Triple> {
        self.by_subject
            .get(node)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(|&index| &self.triples[index])
            .filter(|triple| triple.predicate.as_str() == RDF_TYPE)
            .collect()
    }

    /// The other records `closure`'s triples point at, each once, in the order first pointed at.
    fn linked_records(
        &'a self,
        root: &NamedOrBlankNode,
        closure: &Closure<'_>,
        records: &HashSet<&NamedOrBlankNode>,
    ) -> Vec<&'a NamedOrBlankNode> {
        let mut linked: Vec<&'a NamedOrBlankNode> = Vec::new();
        for &index in &closure.triples {
            let target = match &self.triples[index].object {
                Term::NamedNode(named) => {
                    self.described_node(&NamedOrBlankNode::from(named.clone()))
                }
                Term::BlankNode(blank) => {
                    self.described_node(&NamedOrBlankNode::from(blank.clone()))
                }
                _ => None,
            };
            if let Some(target) = target
                && target != root
                && records.contains(target)
                && !linked.contains(&target)
            {
                linked.push(target);
            }
        }
        linked
    }

    /// The stored copy of `node` when the file describes it.
    fn described_node(&'a self, node: &NamedOrBlankNode) -> Option<&'a NamedOrBlankNode> {
        self.by_subject.get_key_value(node).map(|(key, _)| *key)
    }

    fn count_by_class<'n>(
        &self,
        nodes: impl Iterator<Item = &'n NamedOrBlankNode>,
    ) -> Vec<PartCount> {
        let mut counts: Vec<PartCount> = Vec::new();
        for node in nodes {
            let class = self.classes_of(node).into_iter().next();
            match counts.iter_mut().find(|entry| entry.class == class) {
                Some(entry) => entry.count += 1,
                None => counts.push(PartCount { class, count: 1 }),
            }
        }
        counts
    }
}

/// Writes `triples` as Turtle, declaring only the file's prefixes that the triples use.
fn write_turtle(triples: &[&Triple], prefixes: &[(String, String)]) -> Result<String, SplitError> {
    let mut used_namespaces: BTreeSet<&str> = BTreeSet::new();
    let mut iris: Vec<&str> = Vec::new();
    for triple in triples {
        if let NamedOrBlankNode::NamedNode(node) = &triple.subject {
            iris.push(node.as_str());
        }
        iris.push(triple.predicate.as_str());
        match &triple.object {
            Term::NamedNode(node) => iris.push(node.as_str()),
            Term::Literal(literal) => iris.push(literal.datatype().as_str()),
            _ => {}
        }
    }
    let mut serializer = RdfSerializer::from_format(RdfFormat::Turtle);
    for (name, namespace) in prefixes {
        if iris.iter().any(|iri| iri.starts_with(namespace.as_str()))
            && used_namespaces.insert(namespace.as_str())
        {
            serializer = serializer
                .with_prefix(name.clone(), namespace.clone())
                .map_err(|error| SplitError::Serialize(error.to_string()))?;
        }
    }
    let mut writer = serializer.for_writer(Vec::new());
    for triple in triples {
        writer
            .serialize_triple(triple.as_ref())
            .map_err(|error| SplitError::Serialize(error.to_string()))?;
    }
    let bytes = writer
        .finish()
        .map_err(|error| SplitError::Serialize(error.to_string()))?;
    String::from_utf8(bytes).map_err(|error| SplitError::Serialize(error.to_string()))
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)] // a failed expectation is how a test fails
mod tests {
    use super::*;

    const DCAT: &str = "http://www.w3.org/ns/dcat#";

    fn classes(names: &[&str]) -> RecordRules {
        RecordRules {
            record_classes: names.iter().map(|name| format!("{DCAT}{name}")).collect(),
            embedded_predicates: HashSet::new(),
        }
    }

    const FILE: &str = r#"
        @prefix dcat: <http://www.w3.org/ns/dcat#> .
        @prefix dct: <http://purl.org/dc/terms/> .
        @prefix foaf: <http://xmlns.com/foaf/0.1/> .
        @prefix skos: <http://www.w3.org/2004/02/skos/core#> .
        @prefix ex: <http://example.org/> .

        ex:dataset a dcat:Dataset ; dct:title "Dataset" ;
            dct:publisher ex:publisher ; dcat:theme ex:health ;
            dcat:distribution ex:distribution ; dcat:inSeries ex:series .
        ex:distribution a dcat:Distribution ; dct:title "Distribution" ;
            dct:publisher ex:publisher ; dcat:accessService ex:service .
        ex:series a dcat:DatasetSeries ; dct:title "Series" .
        ex:service a dcat:DataService ; dct:title "Service" ; dcat:servesDataset ex:dataset .
        ex:publisher a foaf:Agent ; foaf:name "Publisher" .
        ex:health a skos:Concept .
        ex:orphan a foaf:Agent ; foaf:name "Nobody points here" .
        ex:bare a dcat:Dataset .
    "#;

    fn the_file_split() -> Split {
        split(
            FILE,
            &classes(&["Dataset", "Distribution", "DatasetSeries", "DataService"]),
        )
        .expect("the file splits")
    }

    fn record<'a>(split: &'a Split, name: &str) -> &'a SplitRecord {
        let key = format!("http://example.org/{name}");
        split
            .records
            .iter()
            .find(|record| record.key == key)
            .unwrap_or_else(|| panic!("no record {name}"))
    }

    #[test]
    fn every_node_of_a_record_class_that_says_something_is_a_record() {
        let split = the_file_split();
        let keys: Vec<&str> = split.records.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(
            keys,
            [
                "http://example.org/dataset",
                "http://example.org/distribution",
                "http://example.org/series",
                "http://example.org/service",
            ],
            "a typed node with no other triple (ex:bare) is not a record"
        );
    }

    #[test]
    fn a_record_carries_its_parts_and_only_links_to_other_records() {
        let split = the_file_split();
        let dataset = record(&split, "dataset");
        assert!(
            dataset.document.contains("Publisher"),
            "the publisher is copied in"
        );
        assert!(
            dataset.document.contains("skos:Concept"),
            "so is the theme concept"
        );
        assert!(
            dataset.document.contains("ex:distribution")
                || dataset.document.contains("example.org/distribution"),
            "the link to the distribution stays"
        );
        assert!(
            !dataset.document.contains("\"Distribution\""),
            "but the distribution's own description does not travel with the dataset"
        );
        assert!(!dataset.document.contains("\"Series\""));
    }

    #[test]
    fn a_record_is_checked_with_the_types_of_the_records_it_links_to() {
        let split = the_file_split();
        let dataset = record(&split, "dataset");
        assert_eq!(
            dataset.linked_records,
            [
                "http://example.org/distribution",
                "http://example.org/series"
            ]
        );
        assert!(
            dataset.validation_document.contains("Distribution"),
            "the linked distribution is there as a typed stand-in"
        );
        assert!(
            !dataset.validation_document.contains("\"Distribution\""),
            "but without anything else about it"
        );
        assert!(
            !dataset.document.contains("a dcat:Distribution"),
            "and the stored document does not have it"
        );
        assert!(record(&split, "series").linked_records.is_empty());
    }

    #[test]
    fn a_part_used_by_two_records_is_copied_into_each() {
        let split = the_file_split();
        for name in ["dataset", "distribution"] {
            let record = record(&split, name);
            assert!(
                record.document.contains("Publisher"),
                "{name} holds the publisher"
            );
            assert_eq!(
                record.shared_parts, 1,
                "{name} shares exactly the publisher"
            );
        }
        assert_eq!(record(&split, "series").shared_parts, 0);
    }

    #[test]
    fn parts_are_counted_by_class() {
        let split = the_file_split();
        let dataset = record(&split, "dataset");
        assert_eq!(dataset.parts.len(), 2);
        assert!(dataset.parts.iter().any(|part| part.class.as_deref()
            == Some("http://xmlns.com/foaf/0.1/Agent")
            && part.count == 1));
    }

    #[test]
    fn nodes_no_record_reaches_are_reported_not_dropped_silently() {
        let split = the_file_split();
        assert_eq!(
            split.unused_parts,
            vec![
                PartCount {
                    class: Some("http://xmlns.com/foaf/0.1/Agent".to_owned()),
                    count: 1
                },
                PartCount {
                    class: Some(format!("{DCAT}Dataset")),
                    count: 1
                },
            ]
        );
    }

    #[test]
    fn a_record_document_is_valid_turtle_with_its_own_node_first() {
        let split = the_file_split();
        for record in &split.records {
            let derived = crate::resource_summary::derive(&record.document);
            assert_eq!(
                derived.subject_iri.as_deref(),
                Some(record.key.as_str()),
                "the summary of {} is about {}",
                record.key,
                record.key
            );
            assert!(derived.title.is_some());
        }
    }

    #[test]
    fn only_the_prefixes_a_record_uses_are_declared() {
        let split = the_file_split();
        let series = &record(&split, "series").document;
        assert!(series.contains("@prefix dct:"));
        assert!(!series.contains("@prefix foaf:"));
        assert!(!series.contains("@prefix skos:"));
    }

    #[test]
    fn a_blank_node_nothing_points_at_is_a_record_and_a_pointed_at_one_is_a_part() {
        let turtle = r#"
            @prefix dcat: <http://www.w3.org/ns/dcat#> .
            @prefix dct: <http://purl.org/dc/terms/> .
            [ a dcat:Dataset ; dct:title "Loose" ] .
            [ a dcat:Dataset ; dct:title "Held" ; dcat:distribution [ a dcat:Distribution ; dct:title "Inner" ] ] .
        "#;
        let split = split(turtle, &classes(&["Dataset", "Distribution"])).expect("splits");
        let keys: Vec<&str> = split.records.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(
            keys,
            ["#1", "#2"],
            "the distribution is held by a dataset, so it is no record"
        );
        assert_eq!(split.records[1].parts[0].count, 1);
    }

    #[test]
    fn invalid_turtle_is_reported_with_the_parsers_message() {
        let error = split("ex:a ex:b", &classes(&["Dataset"])).expect_err("not Turtle");
        assert!(matches!(error, SplitError::InvalidTurtle(_)));
    }

    /// The Health-RI metadata repository's own "known good" file (`tests/testdata/knownGood.ttl`,
    /// at c61ccb2) against the two schemas a Metadata Point seeded by `seed-data` holds: the record classes
    /// are worked out from the schemas exactly as `resource_import` does.
    #[test]
    fn the_health_ri_known_good_file_splits_into_its_datasets_series_services_and_distributions() {
        const HEALTH_RI: &str =
            include_str!("../../../tools/seed-data/fixtures/schemas/health-ri-metadata-2.0.0.ttl");
        const DCAT_AP: &str =
            include_str!("../../../tools/seed-data/fixtures/schemas/dcat-ap-3.0.0.ttl");
        const FILE: &str = include_str!("../tests/fixtures/known-good.ttl");

        let rules = RecordRules::from_schemas([HEALTH_RI, DCAT_AP]).expect("schemas parse");

        let split = split(FILE, &rules).expect("the file splits");

        let count_of = |class: &str| {
            split
                .records
                .iter()
                .filter(|record| record.types.iter().any(|t| t == class))
                .count()
        };
        assert_eq!(count_of(&format!("{DCAT}Dataset")), 2);
        assert_eq!(count_of(&format!("{DCAT}DatasetSeries")), 2);
        assert_eq!(count_of(&format!("{DCAT}Distribution")), 6);
        assert_eq!(count_of(&format!("{DCAT}DataService")), 2);
        assert_eq!(
            count_of("http://www.w3.org/ns/adms#Identifier")
                + count_of("http://www.w3.org/ns/prov#Attribution"),
            0,
            "the schemas fill these in place, so they are parts of a record"
        );
        assert!(split.unused_parts.is_empty());

        let keys: HashSet<&str> = split.records.iter().map(|r| r.key.as_str()).collect();
        assert_eq!(
            keys.len(),
            split.records.len(),
            "every record has a key of its own"
        );

        // The report that started this: the second data service was the only record saved.
        let dataset = split
            .records
            .iter()
            .find(|record| record.key == "http://www.example.com/test_dataset")
            .expect("the first dataset is a record");
        assert!(dataset.document.contains("Health-RI v2 test dataset (EN)"));
        assert!(
            !dataset.document.contains("Example dataservice"),
            "a dataset does not carry the services that serve it"
        );
        assert!(
            dataset
                .parts
                .iter()
                .any(|part| part.class.as_deref() == Some("http://xmlns.com/foaf/0.1/Agent")),
            "its publisher and creators come with it"
        );

        for record in &split.records {
            let derived = crate::resource_summary::derive(&record.document);
            assert_eq!(
                derived.subject_iri.as_deref(),
                Some(record.key.as_str()),
                "{} describes itself",
                record.key
            );
        }
    }

    #[test]
    fn a_file_with_no_record_classes_has_no_records() {
        let split = split(FILE, &RecordRules::default()).expect("splits");
        assert!(split.records.is_empty());
    }
}
