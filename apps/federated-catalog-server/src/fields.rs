//! Turns the SHACL shapes a source publishes into the fields a search can filter on, and merges
//! the fields of several sources.
//!
//! The catalog knows no metadata vocabulary: a field exists because some source's schema
//! declares it. Reading shapes and deciding what to do when sources disagree about a property is
//! done here, once, so the client only renders the result and the structured search can validate
//! and compile a filter against the very same fields.
//!
//! Like the client's form code this is deliberately flat: it reads a property shape's path, name,
//! datatype, node kind and `sh:in` values, and ignores `sh:node`/`sh:class` sub-shapes, grouping
//! and composition. A property using one of those still gets a field (with the unknown parts
//! left empty), which a UI shows as plain text rather than hiding the property.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use oxigraph::io::RdfFormat;
use oxigraph::model::{NamedNodeRef, NamedOrBlankNode, Term};
use oxigraph::store::Store;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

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
const RDF_FIRST: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/1999/02/22-rdf-syntax-ns#first");
const RDF_REST: NamedNodeRef<'static> =
    NamedNodeRef::new_unchecked("http://www.w3.org/1999/02/22-rdf-syntax-ns#rest");
const RDF_NIL: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#nil";

const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_DATE: &str = "http://www.w3.org/2001/XMLSchema#date";
const XSD_DATE_TIME: &str = "http://www.w3.org/2001/XMLSchema#dateTime";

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
}

impl PropertyShape {
    /// Whether two shapes would take the same kind of filter value.
    fn agrees_with(&self, other: &Self) -> bool {
        self.datatype == other.datatype
            && self.node_kind == other.node_kind
            && self.in_values == other.in_values
    }

    /// What a field falls back to when sources disagree: no datatype, node kind or value list,
    /// so a UI offers only the operators that are safe for raw text.
    fn plain_text(path: &str, name: Option<&String>) -> Self {
        Self {
            path: path.to_owned(),
            name: name.cloned(),
            datatype: None,
            node_kind: None,
            in_values: None,
        }
    }
}

/// The comparisons a filter can apply to a field's value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum FilterOperator {
    Contains,
    Equals,
    Before,
    After,
    Between,
    Is,
}

/// What kind of value a field takes, which decides the operators it accepts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Widget {
    Text,
    Uri,
    Date,
    Boolean,
    Select,
}

impl Widget {
    /// The operators that make sense for this kind of value: a date has ranges, a boolean only an
    /// exact match.
    #[must_use]
    pub const fn operators(self) -> &'static [FilterOperator] {
        match self {
            Self::Text => &[FilterOperator::Contains, FilterOperator::Equals],
            Self::Uri | Self::Select => &[FilterOperator::Equals],
            Self::Boolean => &[FilterOperator::Is],
            Self::Date => &[
                FilterOperator::Before,
                FilterOperator::After,
                FilterOperator::Equals,
                FilterOperator::Between,
            ],
        }
    }
}

impl PropertyShape {
    /// Which kind of value this shape takes: allowed values first, then the datatype, then an IRI
    /// node kind, and plain text otherwise. The same rule the client's search builder uses to
    /// pick an input (they share a test table, `widget-operators.json`), so the operators the UI
    /// offers are the ones this node accepts.
    #[must_use]
    pub fn widget(&self) -> Widget {
        if self.in_values.is_some() {
            return Widget::Select;
        }
        match self.datatype.as_deref() {
            Some(XSD_BOOLEAN) => Widget::Boolean,
            Some(XSD_DATE | XSD_DATE_TIME) => Widget::Date,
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
    /// Whether the declarations disagree on datatype, node kind or allowed values.
    has_datatype_conflict: bool,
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

    /// The labels of the sources that declare this field, in the order they are listed.
    pub fn origin_labels(&self) -> impl Iterator<Item = &str> {
        self.origins.iter().map(|origin| origin.label.as_str())
    }
}

/// Merges the shapes of several sources by property path.
///
/// Where every declaration of a path agrees, the field behaves like that shared shape; where they
/// don't, the field still appears, as plain text and flagged, instead of being dropped or taking
/// one source's definition. Sorted by path, with sources and their shapes in a fixed order, so
/// the result doesn't depend on which source answered first.
#[must_use]
pub fn merge_fields(sources: &[SourceShapes]) -> Vec<SearchField> {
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
            let has_datatype_conflict = origins
                .iter()
                .any(|origin| !origin.shape.agrees_with(first));
            let representative_shape = if has_datatype_conflict {
                PropertyShape::plain_text(path, first.name.as_ref())
            } else {
                first.clone()
            };
            SearchField {
                path: path.to_owned(),
                representative_shape,
                origins,
                has_datatype_conflict,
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
        first_object(store, property, SH_NODE_KIND)?.map(|term| local_name(&text(&term)));
    let in_values = match first_object(store, property, SH_IN)? {
        Some(head) => Some(read_list(store, head)?),
        None => None,
    };
    Ok(Some(PropertyShape {
        path: path.into_string(),
        name: first_object(store, property, SH_NAME)?.map(|term| text(&term)),
        datatype: first_object(store, property, SH_DATATYPE)?.map(|term| text(&term)),
        node_kind,
        in_values,
    }))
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
    objects.sort_by_key(text);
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
        items.push(text(&item));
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

/// A term's plain text: a literal's value, or an IRI.
#[allow(clippy::match_wildcard_for_single_variants)] // a quoted triple exists only with RDF-star on
fn text(term: &Term) -> String {
    match term {
        Term::NamedNode(node) => node.as_str().to_owned(),
        Term::Literal(literal) => literal.value().to_owned(),
        other => other.to_string(),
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
        }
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
                },
                PropertyShape {
                    path: "http://purl.org/dc/terms/title".to_owned(),
                    name: Some("Title".to_owned()),
                    datatype: Some(XSD_STRING.to_owned()),
                    node_kind: None,
                    in_values: None,
                },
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
        let fields = merge_fields(&[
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
    fn keeps_a_field_only_one_source_declares() {
        let fields = merge_fields(&[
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

        let fields = merge_fields(&[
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
            }
        );
        assert_eq!(fields[0].origins.len(), 2, "both declarations are kept");
    }

    #[test]
    fn different_allowed_values_or_node_kinds_also_conflict() {
        let mut with_values = shape("urn:p", None);
        with_values.in_values = Some(vec!["a".to_owned()]);
        let mut with_kind = shape("urn:q", None);
        with_kind.node_kind = Some("IRI".to_owned());

        let fields = merge_fields(&[
            source("Alpha", vec![with_values, with_kind]),
            source("Beta", vec![shape("urn:p", None), shape("urn:q", None)]),
        ]);

        assert!(fields.iter().all(|field| field.has_datatype_conflict));
    }

    #[test]
    fn one_source_declaring_a_property_twice_the_same_way_is_listed_once() {
        let fields = merge_fields(&[source(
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

        let fields = merge_fields(&[alpha, via_catalog]);

        assert_eq!(fields[0].origins.len(), 1, "listed once, not once per path");
        assert_eq!(fields[0].origins[0].label, "Alpha");
    }

    #[derive(serde::Deserialize)]
    struct WidgetCase {
        name: String,
        shape: FixtureShape,
        widget: String,
        operators: Vec<FilterOperator>,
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
    /// `widget-operators.spec.ts`): both sides must pick the same widget and operators.
    #[test]
    fn widget_and_operators_match_the_table_shared_with_the_client() {
        let cases: Vec<WidgetCase> = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/search-builder/fixtures/widget-operators.json"
        )))
        .expect("fixture parses");

        for case in cases {
            let shape = PropertyShape {
                path: "urn:test:path".to_owned(),
                name: None,
                datatype: case.shape.datatype,
                node_kind: case.shape.node_kind,
                in_values: case.shape.in_values,
            };
            let widget = shape.widget();
            let expected = match case.widget.as_str() {
                "text" => Widget::Text,
                "uri" => Widget::Uri,
                "date" => Widget::Date,
                "boolean" => Widget::Boolean,
                "select" => Widget::Select,
                other => panic!("unknown widget {other} in {}", case.name),
            };
            assert_eq!(widget, expected, "{}", case.name);
            assert_eq!(
                widget.operators(),
                case.operators.as_slice(),
                "{}",
                case.name
            );
        }
    }
}
