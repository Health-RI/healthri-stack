import { DataFactory } from 'n3';
import type { BlankNode, NamedNode, Quad_Object, Store } from 'n3';
import type { NestedShape } from './nested-shape';
import type { PropertyShape } from './property-shape';
import type { PropertyValues } from './resource-form-data';
import { RDF_TYPE, isReferenced, parseDocument } from './rdf-document';

const { namedNode, blankNode, quad } = DataFactory;

/**
 * One nested record a property holds (one publisher, one contact point), as the form edits it.
 */
export interface NestedEntry {
  /**
   * Which of the property's records in the stored document this entry is, by position, or `null`
   * for one added in the form. A position rather than a node label: a blank node gets a new
   * label each time a document is parsed, but the document the form was filled from is the one
   * it is saved into, so the n-th record is the same record both times.
   */
  readonly origin: number | null;
  /** The record's own web address (an organisation's ROR id); empty for a record without one. */
  readonly iri: string;
  /** The record's fields, by property path. */
  readonly values: PropertyValues;
}

/** Each nested property's records, keyed by property path; absent means untouched. */
export type NestedValues = Partial<Record<string, readonly NestedEntry[]>>;

/** A record with no web address and no field filled in: nothing to save. */
export function isEmptyEntry(entry: NestedEntry): boolean {
  return (
    entry.iri.trim().length === 0 &&
    Object.values(entry.values).every((values) =>
      (values ?? []).every((value) => value.trim().length === 0),
    )
  );
}

/**
 * The records each nested property holds, as `countMissingRequired`'s "already has a value" input:
 * one placeholder per record with anything in it, so a required publisher counts as filled once a
 * record for it has been started.
 */
export function filledRecords(values: NestedValues): Partial<Record<string, string[]>> {
  const filled: Partial<Record<string, string[]>> = {};
  for (const [path, entries] of Object.entries(values)) {
    const records = (entries ?? []).filter((entry) => !isEmptyEntry(entry));
    if (records.length > 0) {
      // eslint-disable-next-line security/detect-object-injection -- `path` is a key of `values` itself, which the form keys by schema property path.
      filled[path] = records.map((entry) => entry.iri);
    }
  }
  return filled;
}

/** A record to start filling in. */
export function emptyEntry(): NestedEntry {
  return { origin: null, iri: '', values: {} };
}

/**
 * Reads the records `subjectIri` holds for each nested property: every non-literal value, in
 * document order, with its web address (if it has one) and the fields its nested shape lists.
 */
export function nestedValuesFromRdf(
  turtle: string,
  subjectIri: string,
  nested: ReadonlyMap<string, NestedShape>,
): NestedValues {
  const { store } = parseDocument(turtle);
  const subject = namedNode(subjectIri);
  const result: NestedValues = {};
  for (const [path, nestedShape] of nested) {
    const records = recordsOf(store, subject, path);
    if (records.length > 0) {
      // eslint-disable-next-line security/detect-object-injection -- `path` is a property path from the schema's own shapes (the `nested` map's keys), not user input, and the object is a fresh plain record.
      result[path] = records.map((node, origin) => ({
        origin,
        iri: node.termType === 'NamedNode' ? node.value : '',
        values: fieldValues(store, node, nestedShape.shapes),
      }));
    }
  }
  return result;
}

/**
 * Writes the form's nested records into `store` under `subject`. A property whose entries are
 * absent from `values` is left exactly as stored. Otherwise each non-empty entry becomes a record
 * (its web address, or the blank node it was, or a new blank node), typed with the nested
 * shape's class and holding the entry's fields; a field the form has no shape for, on a record
 * it was read from, is kept. A record no longer held by anything is removed with its description.
 */
export function applyNestedValues(
  store: Store,
  subject: NamedNode,
  nested: ReadonlyMap<string, NestedShape>,
  values: NestedValues,
): void {
  for (const [path, nestedShape] of nested) {
    // eslint-disable-next-line security/detect-object-injection -- `path` is a property path from the schema's own shapes (the `nested` map's keys), not user input.
    const entries = values[path];
    if (entries === undefined) {
      continue;
    }
    const predicate = namedNode(path);
    const previous = recordsOf(store, subject, path);
    for (const node of previous) {
      store.removeQuad(quad(subject, predicate, node));
    }

    for (const entry of entries) {
      if (isEmptyEntry(entry)) {
        continue;
      }
      const original = entry.origin === null ? undefined : previous[entry.origin];
      const iri = entry.iri.trim();
      let node: NamedNode | BlankNode;
      if (iri.length > 0) {
        node = namedNode(iri);
      } else if (original?.termType === 'BlankNode') {
        node = original;
      } else {
        node = blankNode();
      }
      store.addQuad(quad(subject, predicate, node));
      if (nestedShape.typeIri !== null) {
        addType(store, node, nestedShape.typeIri);
      }
      writeFields(store, node, nestedShape.shapes, entry.values);
    }

    for (const node of previous) {
      removeIfOrphaned(store, node);
    }
  }
}

/**
 * For a field whose values are instances of a class (`sh:class`) described nowhere in the schema
 * (an access-rights or legislation term): types each value it holds as that class, which is what
 * the class constraint checks. Values it no longer holds lose a description nothing refers to.
 */
export function typeClassValues(
  store: Store,
  subject: NamedNode,
  shape: PropertyShape,
  removed: readonly Quad_Object[],
): void {
  if (!shape.class) {
    return;
  }
  for (const value of store.getObjects(subject, namedNode(shape.path), null)) {
    if (value.termType === 'NamedNode') {
      addType(store, value, shape.class);
    }
  }
  for (const value of removed) {
    removeIfOrphaned(store, value);
  }
}

function recordsOf(store: Store, subject: NamedNode, path: string): (NamedNode | BlankNode)[] {
  return store
    .getObjects(subject, namedNode(path), null)
    .filter(
      (object): object is NamedNode | BlankNode =>
        object.termType === 'NamedNode' || object.termType === 'BlankNode',
    );
}

function fieldValues(
  store: Store,
  node: NamedNode | BlankNode,
  shapes: readonly PropertyShape[],
): PropertyValues {
  const values: PropertyValues = {};
  for (const shape of shapes) {
    const objects = store
      .getObjects(node, namedNode(shape.path), null)
      .filter((object) => object.termType !== 'BlankNode');
    if (objects.length > 0) {
      values[shape.path] = objects.map((object) => object.value);
    }
  }
  return values;
}

function addType(store: Store, node: NamedNode | BlankNode, typeIri: string): void {
  if (store.countQuads(node, namedNode(RDF_TYPE), namedNode(typeIri), null) === 0) {
    store.addQuad(quad(node, namedNode(RDF_TYPE), namedNode(typeIri)));
  }
}

/**
 * Replaces `node`'s values for each of `shapes` with `values`, keeping a value's original term
 * (and so its language tag) when it is unchanged. Shared with the top-level form's own fields.
 */
export function writeFields(
  store: Store,
  node: NamedNode | BlankNode,
  shapes: readonly PropertyShape[],
  values: PropertyValues,
  toTerm: (value: string, shape: PropertyShape) => Quad_Object = defaultTerm,
): void {
  for (const shape of shapes) {
    const predicate = namedNode(shape.path);
    const previous = store
      .getQuads(node, predicate, null, null)
      .filter((existing) => existing.object.termType !== 'BlankNode');
    const originalTerms = new Map(previous.map((existing) => [existing.object.value, existing]));
    store.removeQuads(previous);

    for (const value of values[shape.path] ?? []) {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const original = originalTerms.get(value);
      store.addQuad(original ?? quad(node, predicate, toTerm(trimmed, shape)));
    }
    if (node.termType === 'NamedNode') {
      typeClassValues(
        store,
        node,
        shape,
        previous.map((existing) => existing.object),
      );
    }
  }
}

function defaultTerm(value: string, shape: PropertyShape): Quad_Object {
  return objectTerm(value, shape);
}

/** Node kinds whose typed-in value is a web address, not text. */
const IRI_NODE_KINDS = new Set(['IRI', 'BlankNodeOrIRI', 'IRIOrLiteral']);

/**
 * The RDF term a typed-in value becomes: a web address when the property holds one (an IRI node
 * kind, or instances of a class, which a literal can never be), otherwise a literal of the
 * property's datatype.
 */
export function objectTerm(value: string, shape: PropertyShape): Quad_Object {
  if ((shape.nodeKind !== null && IRI_NODE_KINDS.has(shape.nodeKind)) || shape.class) {
    return namedNode(value);
  }
  return shape.datatype !== null
    ? DataFactory.literal(value, namedNode(shape.datatype))
    : DataFactory.literal(value);
}

function removeIfOrphaned(store: Store, node: Quad_Object): void {
  if (node.termType !== 'NamedNode' && node.termType !== 'BlankNode') {
    return;
  }
  if (isReferenced(store, node)) {
    return;
  }
  const described = store.getQuads(node, null, null, null);
  store.removeQuads(described);
  for (const { object } of described) {
    if (object.termType === 'BlankNode') {
      removeIfOrphaned(store, object);
    }
  }
}
