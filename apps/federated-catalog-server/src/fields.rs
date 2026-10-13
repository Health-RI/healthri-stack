//! Turns the SHACL shapes a source publishes into the fields a search can filter on, and merges
//! the fields of several sources.
//!
//! The catalog knows no metadata vocabulary: a field exists because some source's schema
//! declares it. Reading shapes and deciding what to do when sources disagree about a property is
//! done here, once, so the client only renders the result and the structured search can validate
//! and compile a filter against the very same fields.
//!
//! Like the client's form code this is deliberately flat: it reads a property shape's path, name,
//! datatype, node kind, `sh:in` values, `sh:order` and `sh:minCount`, and ignores
//! `sh:node`/`sh:class` sub-shapes, grouping and composition. A property using one of those still
//! gets a field (with the unknown parts left empty), which a UI shows as plain text rather than
//! hiding the property.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use oxigraph::io::RdfFormat;
use oxigraph::model::{NamedNodeRef, NamedOrBlankNode, Term};
use oxigraph::store::Store;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::sparql_results::term_text;

const SH_PROPERTY: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#property");
const SH_PATH: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#path");
const SH_NAME: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#name");
const SH_DATATYPE: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#datatype");
const SH_NODE_KIND: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#nodeKind");
const SH_IN: NamedNodeRef<'static> = NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#in");
const SH_ORDER: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#order");
const SH_MIN_COUNT: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/ns/shacl#minCount");
const RDF_FIRST: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/1999/02/22-rdf-syntax-ns#first");
const RDF_REST: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/1999/02/22-rdf-syntax-ns#rest");
const RDF_NIL: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#nil";

const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_DATE: &str = "http://www.w3.org/2001/XMLSchema#date";
const XSD_DATE_TIME: &str = "http://www.w3.org/2001/XMLSchema#dateTime";
const XSD: &str = "http://www.w3.org/2001/XMLSchema#";
/// The XSD datatypes whose values are numbers, by local name: the ones a range of numbers can be
/// compared against.
const XSD_NUMERIC: [&str; 16] = [
    "decimal",
    "integer",
    "int",
    "long",
    "short",
    "byte",
    "nonNegativeInteger",
    "positiveInteger",
    "nonPositiveInteger",
    "negativeInteger",
    "unsignedLong",
    "unsignedInt",
    "unsignedShort",
    "unsignedByte",
    "double",
    "float",
];

/// The longest `sh:in` list read. A source is a remote party, so a list that is absurdly long (or
/// loops back on itself) must not be able to stall or exhaust this node.
const MAX_LIST_ITEMS: usize = 1000;

#[derive(Debug, thiserror::Error)]
#[error("unreadable SHACL shapes: {0}")]
pub struct UnreadableShapes(String);

/// One `sh:property` block, reduced to what a filter needs.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, ToSchema)]
pub struct PropertyShape {
    pub path: String,
    pub name: Option<String>,
    pub datatype: Option<String>,
    /// The `sh:nodeKind` local name, e.g. `IRI` or `Literal`.
    pub node_kind: Option<String>,
    /// The values `sh:in` allows, if it is present.
    #[serde(rename = "in")]
    pub in_values: Option<Vec<String>>,
    /// The schema's `sh:order` for the property, which a UI uses to put fields in order.
    pub order: Option<i64>,
    /// The schema's `sh:minCount`; at least one means every resource must have the property.
    pub min_count: Option<u64>,
}

impl PropertyShape {
    /// The one shape both declarations of a property describe, or `None` when they can't both
    /// hold. A declaration is a set of constraints, so the merge is their conjunction: an aspect
    /// one leaves out agrees with anything the other says, an IRI fits a blank node or IRI, a
    /// literal fits a datatype, and a date and a date-time (or two kinds of number) are the same
    /// kind of value. Where both narrow it the first one's value is kept. What a field is called
    /// and how prominent it is never conflict. The client's search builder merges by the same rule
    /// (they share a test table, `shape-merge.json`).
    fn unify(&self, other: &Self) -> Option<Self> {
        let in_values = match (&self.in_values, &other.in_values) {
            (Some(mine), Some(theirs)) if mine != theirs => return None,
            (mine, theirs) => mine.clone().or_else(|| theirs.clone()),
        };
        Some(Self {
            path: self.path.clone(),
            name: self.name.clone().or_else(|| other.name.clone()),
            datatype: unify_datatype(self.datatype.as_deref(), other.datatype.as_deref()).ok()?,
            node_kind: unify_node_kind(self.node_kind.as_deref(), other.node_kind.as_deref())
                .ok()?,
            in_values,
            order: self.order.into_iter().chain(other.order).min(),
            min_count: self.min_count.into_iter().chain(other.min_count).max(),
        })
    }

    /// What a field falls back to when sources disagree: no datatype, node kind or value list,
    /// so it is filtered as raw text. The order and `sh:minCount` of `first` are kept: they say
    /// how prominent the field is, not what its values are.
    fn plain_text(first: &Self) -> Self {
        Self {
            path: first.path.clone(),
            name: first.name.clone(),
            datatype: None,
            node_kind: None,
            in_values: None,
            order: first.order,
            min_count: first.min_count,
        }
    }
}

/// How a field is filtered in a search: by picking some of its values (any of them may match), or
/// by a range its value must lie in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum FacetKind {
    Values,
    Range,
}

/// What kind of value a field takes, which decides how it is filtered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Widget {
    Text,
    Uri,
    Date,
    Number,
    Boolean,
    Select,
}

impl Widget {
    /// How a field of this kind is filtered: dates and numbers by a range, everything else by
    /// picking values.
    #[must_use]
    pub const fn facet(self) -> FacetKind {
        match self {
            Self::Date | Self::Number => FacetKind::Range,
            Self::Text | Self::Uri | Self::Boolean | Self::Select => FacetKind::Values,
        }
    }
}

impl PropertyShape {
    /// Which kind of value this shape takes: allowed values first, then the datatype, then an IRI
    /// node kind, and plain text otherwise. The same rule the client's search builder uses to
    /// pick a facet (they share a test table, `facet-kinds.json`), so the facet the UI offers is
    /// the one this node accepts.
    #[must_use]
    pub fn widget(&self) -> Widget {
        if self.in_values.is_some() {
            return Widget::Select;
        }
        match self.datatype.as_deref() {
            Some(XSD_BOOLEAN) => Widget::Boolean,
            Some(XSD_DATE | XSD_DATE_TIME) => Widget::Date,
            Some(datatype) if is_numeric(datatype) => Widget::Number,
            Some(_) => Widget::Text,
            None => {
                if self.node_kind.as_deref() == Some("IRI") {
                    Widget::Uri
                } else {
                    Widget::Text
                }
            }
        }
    }
}

/// Two declarations of a property that can't both hold.
struct Conflict;

/// Two datatypes are compatible when they are equal or both dates or both numbers; the datatype to
/// keep is the first one given.
fn unify_datatype(mine: Option<&str>, theirs: Option<&str>) -> Result<Option<String>, Conflict> {
    let is_date = |datatype: &str| matches!(datatype, XSD_DATE | XSD_DATE_TIME);
    match (mine, theirs) {
        (Some(mine), Some(theirs))
            if mine != theirs
                && !(is_date(mine) && is_date(theirs))
                && !(is_numeric(mine) && is_numeric(theirs)) =>
        {
            Err(Conflict)
        }
        (mine, theirs) => Ok(mine.or(theirs).map(str::to_owned)),
    }
}

/// The kinds of node an `sh:nodeKind` allows, as a set: blank node, IRI, literal.
const NODE_KINDS: [(&str, u8); 6] = [
    ("BlankNode", 0b001),
    ("IRI", 0b010),
    ("Literal", 0b100),
    ("BlankNodeOrIRI", 0b011),
    ("BlankNodeOrLiteral", 0b101),
    ("IRIOrLiteral", 0b110),
];

/// The node kind both allow, the narrower one; a conflict when they allow nothing in common. A
/// node kind this doesn't know constrains nothing.
fn unify_node_kind(mine: Option<&str>, theirs: Option<&str>) -> Result<Option<String>, Conflict> {
    let set = |kind: &str| {
        NODE_KINDS
            .iter()
            .find(|(name, _)| *name == kind)
            .map(|(_, set)| *set)
    };
    let (mine_set, theirs_set) = (mine.and_then(set), theirs.and_then(set));
    match (mine_set, theirs_set) {
        (Some(a), Some(b)) => NODE_KINDS
            .iter()
            .find(|(_, set)| *set == a & b)
            .map(|(name, _)| Some((*name).to_owned()))
            .ok_or(Conflict),
        (Some(_), None) => Ok(mine.map(str::to_owned)),
        (None, _) => Ok(theirs.filter(|_| theirs_set.is_some()).map(str::to_owned)),
    }
}

fn is_numeric(datatype: &str) -> bool {
    datatype
        .strip_prefix(XSD)
        .is_some_and(|local| XSD_NUMERIC.contains(&local))
}

/// A source's shapes, ready to merge.
#[derive(Debug, Clone)]
pub struct SourceShapes {
    pub source_id: Uuid,
    pub label: String,
    /// What identifies the source across catalogs: the same FAIR Data Point reached through two
    /// catalogs has two ids, but one base URL.
    pub base_url: String,
    pub shapes: Vec<PropertyShape>,
}

/// One source's declaration of a field.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct FieldOrigin {
    source_id: Uuid,
    label: String,
    base_url: String,
    shape: PropertyShape,
}

impl FieldOrigin {
    #[must_use]
    pub const fn source_id(&self) -> Uuid {
        self.source_id
    }

    #[must_use]
    pub fn label(&self) -> &str {
        &self.label
    }

    #[must_use]
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    #[must_use]
    pub const fn shape(&self) -> &PropertyShape {
        &self.shape
    }
}

/// One property a search can filter on, merged across the sources that declare it.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct SearchField {
    path: String,
    /// What to derive a widget and operators from: the shared shape when every declaration
    /// agrees, plain text when they don't.
    representative_shape: PropertyShape,
    /// Every source's declaration, so a UI can say who defines the field and how.
    origins: Vec<FieldOrigin>,
    /// Whether the declarations can't all hold at once: different datatypes, node kinds with
    /// nothing in common, or different allowed values (see [`PropertyShape::unify`]).
    has_datatype_conflict: bool,
    /// Whether some resource at a source that answered has a value for the field. A schema can
    /// declare far more than any resource fills in, and a facet on an unused field finds nothing.
    in_use: bool,
}

impl SearchField {
    #[must_use]
    pub fn path(&self) -> &str {
        &self.path
    }

    #[must_use]
    pub const fn representative_shape(&self) -> &PropertyShape {
        &self.representative_shape
    }

    /// Every source's declaration of this field.
    #[must_use]
    pub fn origins(&self) -> &[FieldOrigin] {
        &self.origins
    }

    #[must_use]
    pub const fn in_use(&self) -> bool {
        self.in_use
    }

    /// The labels of the sources that declare this field, in the order they are listed.
    pub fn origin_labels(&self) -> impl Iterator<Item = &str> {
        self.origins.iter().map(|origin| origin.label.as_str())
    }
}

/// Merges the shapes of several sources by property path, marking the fields some resource has a
/// value for (`used` holds those paths).
///
/// Where the declarations of a path agree, the field behaves like the shape they describe together;
/// where they can't all hold, the field still appears, as plain text and flagged, instead of being
/// dropped or taking one source's definition. Sorted by path, with sources and their shapes in a fixed order, so
/// the result doesn't depend on which source answered first.
#[must_use]
pub fn merge_fields(sources: &[SourceShapes], used: &BTreeSet<String>) -> Vec<SearchField> {
    let mut ordered: Vec<&SourceShapes> = sources.iter().collect();
    ordered.sort_by(|a, b| a.label.cmp(&b.label).then(a.source_id.cmp(&b.source_id)));

    // The same node reached along two paths is one source: its shapes are pooled under the
    // first label and id it was seen with.
    let mut nodes: BTreeMap<&str, (&SourceShapes, BTreeSet<&PropertyShape>)> = BTreeMap::new();
    for source in &ordered {
        nodes
            .entry(source.base_url.as_str())
            .or_insert_with(|| (source, BTreeSet::new()))
            .1
            .extend(source.shapes.iter());
    }
    let mut nodes: Vec<(&SourceShapes, BTreeSet<&PropertyShape>)> = nodes.into_values().collect();
    nodes.sort_by(|a, b| {
        a.0.label
            .cmp(&b.0.label)
            .then(a.0.source_id.cmp(&b.0.source_id))
    });

    let mut by_path: BTreeMap<&str, Vec<FieldOrigin>> = BTreeMap::new();
    for (source, shapes) in nodes {
        for shape in shapes {
            by_path.entry(&shape.path).or_default().push(FieldOrigin {
                source_id: source.source_id,
                label: source.label.clone(),
                base_url: source.base_url.clone(),
                shape: shape.clone(),
            });
        }
    }

    by_path
        .into_iter()
        .map(|(path, origins)| {
            let first = &origins[0].shape;
            let unified = origins[1..]
                .iter()
                .try_fold(first.clone(), |merged, origin| merged.unify(&origin.shape));
            let has_datatype_conflict = unified.is_none();
            let representative_shape = unified.unwrap_or_else(|| PropertyShape::plain_text(first));
            SearchField {
                path: path.to_owned(),
                representative_shape,
                origins,
                has_datatype_conflict,
                in_use: used.contains(path),
            }
        })
        .collect()
}

/// Reads the property shapes out of a Turtle document: every `sh:property` block that has an IRI
/// as its `sh:path`. Sorted, so the result is the same however the parser happened to order it.
///
/// # Errors
///
/// Returns [`UnreadableShapes`] if `turtle` isn't valid Turtle.
pub fn parse_property_shapes(turtle: &[u8]) -> Result<Vec<PropertyShape>, UnreadableShapes> {
    let store = Store::new().map_err(|error| UnreadableShapes(error.to_string()))?;
    store
        .load_from_reader(RdfFormat::Turtle, turtle)
        .map_err(|error| UnreadableShapes(error.to_string()))?;

    let mut shapes = BTreeSet::new();
    for quad in store.quads_for_pattern(None, Some(SH_PROPERTY), None, None) {
        let quad = quad.map_err(|error| UnreadableShapes(error.to_string()))?;
        let Some(property) = as_subject(quad.object) else {
            continue;
        };
        if let Some(shape) = read_property_shape(&store, &property)? {
            shapes.insert(shape);
        }
    }
    Ok(shapes.into_iter().collect())
}

fn read_property_shape(
    store: &Store,
    property: &NamedOrBlankNode,
) -> Result<Option<PropertyShape>, UnreadableShapes> {
    // A path that isn't an IRI (a sequence or inverse path) isn't a single property to filter on.
    let Some(Term::NamedNode(path)) = first_object(store, property, SH_PATH)? else {
        return Ok(None);
    };
    let node_kind =
        first_object(store, property, SH_NODE_KIND)?.map(|term| local_name(&term_text(&term)));
    let in_values = match first_object(store, property, SH_IN)? {
        Some(head) => Some(read_list(store, head)?),
        None => None,
    };
    Ok(Some(PropertyShape {
        path: path.into_string(),
        name: first_object(store, property, SH_NAME)?.map(|term| term_text(&term)),
        datatype: first_object(store, property, SH_DATATYPE)?.map(|term| term_text(&term)),
        node_kind,
        in_values,
        order: first_object(store, property, SH_ORDER)?.and_then(|term| integer(&term_text(&term))),
        min_count: first_object(store, property, SH_MIN_COUNT)?
            .and_then(|term| term_text(&term).parse().ok()),
    }))
}

/// The integer part of a number's lexical form (`sh:order` may be a decimal), or `None` if it
/// isn't a number. The client's form code reads it the same way (`parseInt`).
fn integer(lexical: &str) -> Option<i64> {
    let whole = lexical.split_once('.').map_or(lexical, |(whole, _)| whole);
    whole.parse().ok()
}

/// The object of `subject predicate ?`; with several (e.g. a name in two languages), the
/// smallest, so the choice doesn't depend on parse order.
fn first_object(
    store: &Store,
    subject: &NamedOrBlankNode,
    predicate: NamedNodeRef<'_>,
) -> Result<Option<Term>, UnreadableShapes> {
    let mut objects = Vec::new();
    for quad in store.quads_for_pattern(Some(subject.as_ref()), Some(predicate), None, None) {
        objects.push(
            quad.map_err(|error| UnreadableShapes(error.to_string()))?
                .object,
        );
    }
    objects.sort_by_key(term_text);
    Ok(objects.into_iter().next())
}

/// Reads an `rdf:List` into its items, up to [`MAX_LIST_ITEMS`] and never twice round a loop.
fn read_list(store: &Store, head: Term) -> Result<Vec<String>, UnreadableShapes> {
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut current = head;
    while items.len() < MAX_LIST_ITEMS {
        if matches!(&current, Term::NamedNode(node) if node.as_str() == RDF_NIL) {
            break;
        }
        let Some(cell) = as_subject(current.clone()) else {
            break;
        };
        if !seen.insert(cell.clone()) {
            break;
        }
        let Some(item) = first_object(store, &cell, RDF_FIRST)? else {
            break;
        };
        items.push(term_text(&item));
        let Some(rest) = first_object(store, &cell, RDF_REST)? else {
            break;
        };
        current = rest;
    }
    Ok(items)
}

// A term can also be a quoted triple (RDF-star) when a dependency turns that on; neither is a node.
#[allow(clippy::match_wildcard_for_single_variants)]
fn as_subject(term: Term) -> Option<NamedOrBlankNode> {
    match term {
        Term::NamedNode(node) => Some(NamedOrBlankNode::NamedNode(node)),
        Term::BlankNode(node) => Some(NamedOrBlankNode::BlankNode(node)),
        _ => None,
    }
}

fn local_name(iri: &str) -> String {
    iri.rsplit(['#', '/']).next().unwrap_or(iri).to_owned()
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;

    const PREFIXES: &str = "@prefix sh: <http://www.w3.org/ns/shacl#> .
        @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
        @prefix dct: <http://purl.org/dc/terms/> .";

    fn parse(properties: &str) -> Vec<PropertyShape> {
        let turtle = format!("{PREFIXES} <urn:shape> a sh:NodeShape ; sh:property {properties} .");
        parse_property_shapes(turtle.as_bytes()).expect("parses")
    }

    fn shape(path: &str, datatype: Option<&str>) -> PropertyShape {
        PropertyShape {
            path: path.to_owned(),
            name: None,
            datatype: datatype.map(str::to_owned),
            node_kind: None,
            in_values: None,
            order: None,
            min_count: None,
        }
    }

    /// Merges with no usage known.
    fn merge(sources: &[SourceShapes]) -> Vec<SearchField> {
        merge_fields(sources, &BTreeSet::new())
    }

    fn source(label: &str, shapes: Vec<PropertyShape>) -> SourceShapes {
        SourceShapes {
            source_id: Uuid::new_v4(),
            label: label.to_owned(),
            base_url: format!("http://{label}.example"),
            shapes,
        }
    }

    const XSD_STRING: &str = "http://www.w3.org/2001/XMLSchema#string";
    const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";

    #[test]
    fn reads_a_property_shapes_path_name_datatype_and_node_kind() {
        let shapes = parse(
            "[ sh:path dct:title ; sh:name \"Title\" ; sh:datatype xsd:string ],
             [ sh:path dct:publisher ; sh:nodeKind sh:IRI ]",
        );

        assert_eq!(
            shapes,
            vec![
                PropertyShape {
                    path: "http://purl.org/dc/terms/publisher".to_owned(),
                    name: None,
                    datatype: None,
                    node_kind: Some("IRI".to_owned()),
                    in_values: None,
                    order: None,
                    min_count: None,
                },
                PropertyShape {
                    path: "http://purl.org/dc/terms/title".to_owned(),
                    name: Some("Title".to_owned()),
                    datatype: Some(XSD_STRING.to_owned()),
                    node_kind: None,
                    in_values: None,
                    order: None,
                    min_count: None,
                },
            ]
        );
    }

    #[test]
    fn reads_the_order_and_min_count_a_ui_ranks_fields_by() {
        let shapes = parse(
            "[ sh:path dct:title ; sh:order 2 ; sh:minCount 1 ],
             [ sh:path dct:issued ; sh:order 1.5 ],
             [ sh:path dct:type ; sh:order \"soon\" ]",
        );

        let read: Vec<(&str, Option<i64>, Option<u64>)> = shapes
            .iter()
            .map(|shape| (shape.path.as_str(), shape.order, shape.min_count))
            .collect();
        assert_eq!(
            read,
            [
                ("http://purl.org/dc/terms/issued", Some(1), None),
                ("http://purl.org/dc/terms/title", Some(2), Some(1)),
                ("http://purl.org/dc/terms/type", None, None),
            ]
        );
    }

    #[test]
    fn reads_the_values_of_an_sh_in_list_in_order() {
        let shapes = parse("[ sh:path dct:type ; sh:in ( \"b\" \"a\" <urn:c> ) ]");

        assert_eq!(
            shapes[0].in_values,
            Some(vec!["b".to_owned(), "a".to_owned(), "urn:c".to_owned()])
        );
    }

    #[test]
    fn a_looping_list_is_read_once_round() {
        let turtle = format!(
            "{PREFIXES} <urn:shape> sh:property [ sh:path dct:type ; sh:in _:a ] .
             _:a <http://www.w3.org/1999/02/22-rdf-syntax-ns#first> \"x\" ;
                 <http://www.w3.org/1999/02/22-rdf-syntax-ns#rest> _:a ."
        );

        let shapes = parse_property_shapes(turtle.as_bytes()).expect("parses");

        assert_eq!(shapes[0].in_values, Some(vec!["x".to_owned()]));
    }

    #[test]
    fn a_path_that_is_not_an_iri_is_not_a_field() {
        let shapes = parse("[ sh:path [ sh:inversePath dct:title ] ], [ sh:path dct:title ]");

        assert_eq!(shapes.len(), 1);
        assert_eq!(shapes[0].path, "http://purl.org/dc/terms/title");
    }

    #[test]
    fn rejects_a_document_that_is_not_turtle() {
        assert!(parse_property_shapes(b"this is not turtle").is_err());
    }

    #[test]
    fn merges_sources_that_agree_into_one_field_that_remembers_who_declares_it() {
        let fields = merge(&[
            source("Beta", vec![shape("urn:p", Some(XSD_STRING))]),
            source("Alpha", vec![shape("urn:p", Some(XSD_STRING))]),
        ]);

        assert_eq!(fields.len(), 1);
        assert!(!fields[0].has_datatype_conflict);
        assert_eq!(
            fields[0].representative_shape.datatype.as_deref(),
            Some(XSD_STRING)
        );
        let labels: Vec<&str> = fields[0].origins.iter().map(|o| o.label.as_str()).collect();
        assert_eq!(labels, ["Alpha", "Beta"]);
    }

    #[test]
    fn marks_the_fields_some_resource_uses() {
        let fields = merge_fields(
            &[source(
                "Alpha",
                vec![shape("urn:a", None), shape("urn:b", None)],
            )],
            &BTreeSet::from(["urn:b".to_owned(), "urn:undeclared".to_owned()]),
        );

        let in_use: Vec<(&str, bool)> = fields
            .iter()
            .map(|field| (field.path(), field.in_use()))
            .collect();
        assert_eq!(in_use, [("urn:a", false), ("urn:b", true)]);
    }

    #[test]
    fn keeps_a_field_only_one_source_declares() {
        let fields = merge(&[
            source("Alpha", vec![shape("urn:a", None)]),
            source("Beta", vec![shape("urn:b", None)]),
        ]);

        let paths: Vec<&str> = fields.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["urn:a", "urn:b"]);
    }

    #[test]
    fn flags_a_disagreement_and_falls_back_to_plain_text_keeping_the_first_name() {
        let mut as_string = shape("urn:p", Some(XSD_STRING));
        as_string.name = Some("Thing".to_owned());
        as_string.order = Some(3);

        let fields = merge(&[
            source("Alpha", vec![as_string]),
            source("Beta", vec![shape("urn:p", Some(XSD_INTEGER))]),
        ]);

        assert!(fields[0].has_datatype_conflict);
        assert_eq!(
            fields[0].representative_shape,
            PropertyShape {
                path: "urn:p".to_owned(),
                name: Some("Thing".to_owned()),
                datatype: None,
                node_kind: None,
                in_values: None,
                order: Some(3),
                min_count: None,
            }
        );
        assert_eq!(fields[0].origins.len(), 2, "both declarations are kept");
    }

    #[derive(serde::Deserialize)]
    struct MergeCase {
        name: String,
        shapes: Vec<FixtureShape>,
        merged: Option<FixtureShape>,
    }

    /// The table the client's search builder is tested against too (see its `filter-field.spec.ts`):
    /// both sides must merge the declarations of a property into the same field.
    #[test]
    fn declarations_merge_as_the_table_shared_with_the_client_says() {
        let cases: Vec<MergeCase> = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/search-builder/fixtures/shape-merge.json"
        )))
        .expect("fixture parses");
        let shape_of = |fixture: FixtureShape| PropertyShape {
            path: "urn:p".to_owned(),
            name: None,
            datatype: fixture.datatype,
            node_kind: fixture.node_kind,
            in_values: fixture.in_values,
            order: None,
            min_count: None,
        };

        for case in cases {
            // One source per declaration, labelled in order, so they merge in the order given.
            let sources: Vec<SourceShapes> = case
                .shapes
                .into_iter()
                .enumerate()
                .map(|(index, fixture)| source(&format!("Source {index}"), vec![shape_of(fixture)]))
                .collect();
            let field = &merge(&sources)[0];

            match case.merged {
                Some(merged) => {
                    assert!(!field.has_datatype_conflict, "{}", case.name);
                    assert_eq!(
                        field.representative_shape,
                        shape_of(merged),
                        "{}",
                        case.name
                    );
                }
                None => assert!(field.has_datatype_conflict, "{}", case.name),
            }
        }
    }

    #[test]
    fn a_merged_field_keeps_the_lowest_order_the_highest_min_count_and_the_first_name() {
        let mut a = shape("urn:p", None);
        a.order = Some(4);
        let mut b = shape("urn:p", Some(XSD_STRING));
        b.name = Some("Title".to_owned());
        b.order = Some(2);
        b.min_count = Some(1);

        let field = &merge(&[source("Alpha", vec![a]), source("Beta", vec![b])])[0];

        assert_eq!(field.representative_shape.name.as_deref(), Some("Title"));
        assert_eq!(field.representative_shape.order, Some(2));
        assert_eq!(field.representative_shape.min_count, Some(1));
        assert_eq!(
            field.representative_shape.datatype.as_deref(),
            Some(XSD_STRING)
        );
    }

    #[test]
    fn one_source_declaring_a_property_twice_the_same_way_is_listed_once() {
        let fields = merge(&[source(
            "Alpha",
            vec![
                shape("urn:p", Some(XSD_STRING)),
                shape("urn:p", Some(XSD_STRING)),
            ],
        )]);

        assert_eq!(fields[0].origins.len(), 1);
        assert!(!fields[0].has_datatype_conflict);
    }

    #[test]
    fn the_same_node_reached_by_two_paths_is_one_source() {
        let alpha = source("Alpha", vec![shape("urn:p", Some(XSD_STRING))]);
        let mut via_catalog = source(
            "Nested view of alpha",
            vec![shape("urn:p", Some(XSD_STRING))],
        );
        via_catalog.base_url.clone_from(&alpha.base_url);

        let fields = merge(&[alpha, via_catalog]);

        assert_eq!(fields[0].origins.len(), 1, "listed once, not once per path");
        assert_eq!(fields[0].origins[0].label, "Alpha");
    }

    #[derive(serde::Deserialize)]
    struct FacetCase {
        name: String,
        shape: FixtureShape,
        widget: String,
        facet: FacetKind,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureShape {
        datatype: Option<String>,
        node_kind: Option<String>,
        #[serde(rename = "in")]
        in_values: Option<Vec<String>>,
    }

    /// The table the client's search builder is tested against too (see its
    /// `facet-kinds.spec.ts`): both sides must pick the same kind of facet for a field.
    #[test]
    fn widget_and_facet_match_the_table_shared_with_the_client() {
        let cases: Vec<FacetCase> = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/search-builder/fixtures/facet-kinds.json"
        )))
        .expect("fixture parses");

        for case in cases {
            let shape = PropertyShape {
                path: "urn:test:path".to_owned(),
                name: None,
                datatype: case.shape.datatype,
                node_kind: case.shape.node_kind,
                in_values: case.shape.in_values,
                order: None,
                min_count: None,
            };
            let widget = shape.widget();
            let expected = match case.widget.as_str() {
                "text" => Widget::Text,
                "uri" => Widget::Uri,
                "date" => Widget::Date,
                "number" => Widget::Number,
                "boolean" => Widget::Boolean,
                "select" => Widget::Select,
                other => panic!("unknown widget {other} in {}", case.name),
            };
            assert_eq!(widget, expected, "{}", case.name);
            assert_eq!(widget.facet(), case.facet, "{}", case.name);
        }
    }
}
