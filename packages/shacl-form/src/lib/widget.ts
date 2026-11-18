import type { PropertyShape } from './property-shape';

export type WidgetKind = 'text' | 'textarea' | 'uri' | 'date' | 'boolean' | 'select';

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const DATE_DATATYPES = new Set([`${XSD}date`, `${XSD}dateTime`]);
/** Node kinds whose value is entered as a web address. */
const IRI_NODE_KINDS = new Set(['IRI', 'BlankNodeOrIRI', 'IRIOrLiteral']);

/**
 * `dash:editor` local name -> widget key. A property whose value is a record with fields of its
 * own (`parseNestedShapes`) is rendered as that record by the form whatever its widget; a
 * `BlankNodeEditor` property with no such record shape falls back to `text`.
 */
const EDITOR_WIDGETS: Readonly<Record<string, WidgetKind>> = {
  TextFieldEditor: 'text',
  TextAreaEditor: 'textarea',
  URIEditor: 'uri',
  DateTimePickerEditor: 'date',
  EnumSelectEditor: 'select',
  BlankNodeEditor: 'text',
};

/**
 * Derives which widget to render for a property shape: the `dash:editor` hint if present and
 * recognized, else a fallback chain read from the plain SHACL constraints (`sh:in` -> select,
 * `xsd:boolean` -> boolean, `xsd:date`/`xsd:dateTime` -> date, any other `sh:datatype` -> text,
 * an IRI node kind or `sh:class` -> uri, otherwise text). Modeled directly on `fairdata-form`'s
 * `derive_widget` (see this package's README) — never produces "no widget", unlike a strict
 * dash:editor-only approach.
 */
export function deriveWidget(shape: PropertyShape): WidgetKind {
  if (shape.editor !== null) {
    const fromEditor = EDITOR_WIDGETS[shape.editor];
    if (fromEditor !== undefined) {
      return fromEditor;
    }
  }

  if (shape.in !== null) {
    return 'select';
  }
  if (shape.datatype === `${XSD}boolean`) {
    return 'boolean';
  }
  if (shape.datatype !== null && DATE_DATATYPES.has(shape.datatype)) {
    return 'date';
  }
  if (shape.datatype !== null) {
    return 'text';
  }
  if (shape.nodeKind !== null && IRI_NODE_KINDS.has(shape.nodeKind)) {
    return 'uri';
  }
  // A value that must be an instance of a class is a thing with a web address, never text.
  if (shape.class) {
    return 'uri';
  }
  return 'text';
}

/**
 * Cardinality is orthogonal to the widget atom (see `fairdata-form`'s ux-mapping doc): `true`
 * when `sh:maxCount` is absent or greater than 1.
 */
export function isMultiple(shape: PropertyShape): boolean {
  return shape.maxCount === null || shape.maxCount > 1;
}
