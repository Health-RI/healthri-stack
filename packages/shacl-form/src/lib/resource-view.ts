import type { Quad_Object, Quad_Subject, Store } from 'n3';
import { DataFactory } from 'n3';
import type { PropertyShape } from './property-shape';
import { RDF_TYPE, parseDocument, rootSubject, subjectsOfClass } from './rdf-document';
import { readableName } from './readable-name';

const { namedNode } = DataFactory;

/** Label-like properties in order of preference: what a node is called when shown by itself. */
const LABEL_PREDICATES = [
  'http://purl.org/dc/terms/title',
  'http://www.w3.org/2000/01/rdf-schema#label',
  'http://www.w3.org/2004/02/skos/core#prefLabel',
  'http://xmlns.com/foaf/0.1/name',
  'http://www.w3.org/2006/vcard/ns#fn',
  'http://schema.org/name',
];

const PREFERRED_LANGUAGE = 'en';
const MAILTO_PREFIX = 'mailto:';

/** How many levels of nested nodes (a contact point inside a dataset) are unfolded. */
const MAX_NESTING = 2;

/** One value of a property, ready to show: literal text, or a node by its label. */
export interface ViewValue {
  /** What to display: the literal, the node's label, or a readable name made from its IRI when it has none. */
  readonly text: string;
  /** The node's IRI when the value is one, so a caller can link it; `null` for a literal or blank node. */
  readonly iri: string | null;
  /** A nested node's own properties; empty for literals and IRIs. */
  readonly details: readonly ViewRow[];
  /** Whether the value is a nested (blank) node rather than a literal or a linked IRI. */
  readonly nested: boolean;
}

/** One property of the resource with its labelled values. */
export interface ViewRow {
  readonly path: string;
  readonly label: string;
  readonly values: readonly ViewValue[];
}

export interface ResourceView {
  /** The `rdf:type`s of the resource's own node. */
  readonly types: readonly string[];
  readonly rows: readonly ViewRow[];
}

/**
 * Properties whose own name means little to a reader, said plainly. Only the ones a record
 * commonly carries (a contact's address, phone and page); every other property is named after
 * itself by [`labelFromIri`].
 */
const PLAIN_LABELS: ReadonlyMap<string, string> = new Map([
  ['http://xmlns.com/foaf/0.1/mbox', 'email'],
  ['http://xmlns.com/foaf/0.1/homepage', 'website'],
  ['http://www.w3.org/2006/vcard/ns#hasEmail', 'email'],
  ['http://www.w3.org/2006/vcard/ns#hasTelephone', 'phone'],
  ['http://www.w3.org/2006/vcard/ns#hasURL', 'website'],
]);

/** `contactPoint` -> `contact point`, `http://…/ns#hasEmail` -> `has email`, `urn:ex:code` -> `code`. */
function labelFromIri(iri: string): string {
  const plain = PLAIN_LABELS.get(iri);
  if (plain !== undefined) {
    return plain;
  }
  const local = iri.slice(
    Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'), iri.lastIndexOf(':')) + 1,
  );
  return local
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
}

function literalsOf(store: Store, subject: Quad_Subject, predicate: string): Quad_Object[] {
  return store
    .getObjects(subject, namedNode(predicate), null)
    .filter((o) => o.termType === 'Literal');
}

/** The first label-like literal `subject` has, preferring English, and which predicate it came from. */
function labelOf(store: Store, subject: Quad_Subject): { text: string; predicate: string } | null {
  for (const predicate of LABEL_PREDICATES) {
    const literals = literalsOf(store, subject, predicate);
    const preferred =
      literals.find((o) => o.termType === 'Literal' && o.language === PREFERRED_LANGUAGE) ??
      literals.find((o) => o.termType === 'Literal' && o.language === '') ??
      literals[0];
    if (preferred !== undefined && preferred.value.trim() !== '') {
      return { text: preferred.value.trim(), predicate };
    }
  }
  return null;
}

function describe(store: Store, term: Quad_Object, depth: number): ViewValue {
  if (term.termType === 'Literal') {
    return { text: term.value, iri: null, details: [], nested: false };
  }
  if (term.termType === 'NamedNode') {
    const label = labelOf(store, term);
    const text = term.value.startsWith(MAILTO_PREFIX)
      ? term.value.slice(MAILTO_PREFIX.length)
      : (label?.text ?? readableName(term.value));
    return { text, iri: term.value, details: [], nested: false };
  }
  if (term.termType === 'BlankNode') {
    const label = labelOf(store, term);
    return {
      text: label?.text ?? '',
      iri: null,
      details:
        depth < MAX_NESTING ? rowsOf(store, term, [], depth + 1, label?.predicate ?? null) : [],
      nested: true,
    };
  }
  return { text: term.value, iri: null, details: [], nested: false };
}

/**
 * The rows of one node: first one row per `shapes` entry that has values, in the shapes' order and
 * with their names, then whatever else the node says, named after the property. `skip` leaves out
 * the property already used as the node's heading, so a nested node does not repeat its own name.
 */
function rowsOf(
  store: Store,
  subject: Quad_Subject,
  shapes: readonly PropertyShape[],
  depth: number,
  skip: string | null,
): ViewRow[] {
  const rows: ViewRow[] = [];
  const shown = new Set<string>([RDF_TYPE]);
  if (skip !== null) {
    shown.add(skip);
  }

  const rowFor = (path: string, label: string): ViewRow | null => {
    const objects = store.getObjects(subject, namedNode(path), null);
    return objects.length === 0
      ? null
      : { path, label, values: objects.map((object) => describe(store, object, depth)) };
  };

  for (const shape of shapes) {
    if (shown.has(shape.path)) {
      continue;
    }
    shown.add(shape.path);
    const row = rowFor(shape.path, shape.name ?? labelFromIri(shape.path));
    if (row !== null) {
      rows.push(row);
    }
  }

  const otherPaths = new Set(
    store.getQuads(subject, null, null, null).map((quad) => quad.predicate.value),
  );
  for (const path of otherPaths) {
    if (shown.has(path)) {
      continue;
    }
    const row = rowFor(path, labelFromIri(path));
    if (row !== null) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * A resource's own node as labelled rows, for reading rather than editing: the properties
 * `shapes` name come first with their schema names, then any others by property name, and linked
 * or nested nodes show their own label instead of an IRI or a blank node id.
 *
 * `targetClass` picks the node when the schema says which class the resource is; without it the
 * document's root node is used. `null` when the document has no typed node (or cannot be parsed).
 */
export function buildResourceView(
  turtle: string,
  shapes: readonly PropertyShape[],
  targetClass: string | null,
): ResourceView | null {
  let store: Store;
  try {
    ({ store } = parseDocument(turtle));
  } catch {
    // A document that does not parse has nothing to read; the caller falls back to the raw text.
    return null;
  }
  const subject =
    (targetClass === null ? null : subjectsOfClass(store, targetClass)[0]) ?? rootSubject(store);
  if (subject === null) {
    return null;
  }
  const types = store
    .getObjects(subject, namedNode(RDF_TYPE), null)
    .filter((object) => object.termType === 'NamedNode')
    .map((object) => object.value);
  return { types, rows: rowsOf(store, subject, shapes, 0, null) };
}

/**
 * What a form cannot edit but must not call empty: per property path, the labels of the nested
 * (blank) nodes the resource's own node holds, such as its publisher or contact point. A form shows
 * these as kept-as-is entries and counts the field as filled, since saving carries them through.
 * A nested node without a label of its own is named after its first literal, or `fallback`.
 */
export function nestedLabels(
  turtle: string,
  shapes: readonly PropertyShape[],
  targetClass: string | null,
  fallback: string,
): Partial<Record<string, string[]>> {
  const view = buildResourceView(turtle, shapes, targetClass);
  const result: Partial<Record<string, string[]>> = {};
  for (const row of view?.rows ?? []) {
    const labels = row.values
      .filter((value) => value.nested)
      .map((value) => value.text || value.details[0]?.values[0]?.text || fallback);
    if (labels.length > 0) {
      result[row.path] = labels;
    }
  }
  return result;
}
