import { DataFactory, Parser, Store } from 'n3';
import type { Term } from 'n3';

const { namedNode } = DataFactory;

const SH = 'http://www.w3.org/ns/shacl#';
const DASH = 'http://datashapes.org/dash#';

/**
 * One SHACL `sh:property` block, flattened for form rendering.
 *
 * Flat itself: a property pointing at a sub-shape keeps only the reference (`node`, `class`), and
 * `parseNestedShapes` resolves it to the fields of the record it describes. `sh:group` grouping,
 * `sh:and` composition and language-tagged literals are not represented; a property using one of
 * those still gets a row here, so a form built from it falls back to a plain field for that
 * property rather than dropping it — see this package's README.
 */
export interface PropertyShape {
  path: string;
  name: string | null;
  datatype: string | null;
  /** The `sh:nodeKind` local name (e.g. `"IRI"`, `"Literal"`), if present. */
  nodeKind: string | null;
  /** Resolved values of `sh:in`, if present. */
  in: string[] | null;
  minCount: number | null;
  maxCount: number | null;
  order: number | null;
  /** The `dash:editor` hint's local name (e.g. `"TextFieldEditor"`), if present. */
  editor: string | null;
  /** The `sh:node` shape a value must conform to (a publisher's `AgentShape`), if present. */
  node?: string | null;
  /** The `sh:class` a value must be an instance of (`foaf:Agent`), if present. */
  class?: string | null;
}

function localName(iri: string): string {
  const splitIndex = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
  return iri.slice(splitIndex + 1);
}

function parseIntOrNull(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function singleValue(store: Store, subject: Term, predicate: string): string | null {
  const quads = store.getQuads(subject, namedNode(predicate), null, null);
  return quads.length > 0 ? quads[0].object.value : null;
}

function parseOnePropertyShape(
  store: Store,
  lists: Record<string, { value: string }[]>,
  property: Term,
): PropertyShape {
  const inQuads = store.getQuads(property, namedNode(`${SH}in`), null, null);
  // `Store.extractLists()` keys its result by the list head's plain `.value` (a blank node's
  // label without the `_:` prefix `termToId` would add), not by `termToId(head)`.
  const inValues =
    inQuads.length > 0 ? (lists[inQuads[0].object.value] ?? []).map((term) => term.value) : null;

  const nodeKindIri = singleValue(store, property, `${SH}nodeKind`);
  const editorIri = singleValue(store, property, `${DASH}editor`);

  return {
    path: singleValue(store, property, `${SH}path`) ?? '',
    name: singleValue(store, property, `${SH}name`),
    datatype: singleValue(store, property, `${SH}datatype`),
    nodeKind: nodeKindIri ? localName(nodeKindIri) : null,
    in: inValues,
    minCount: parseIntOrNull(singleValue(store, property, `${SH}minCount`)),
    maxCount: parseIntOrNull(singleValue(store, property, `${SH}maxCount`)),
    order: parseIntOrNull(singleValue(store, property, `${SH}order`)),
    editor: editorIri ? localName(editorIri) : null,
    node: singleValue(store, property, `${SH}node`),
    class: singleValue(store, property, `${SH}class`),
  };
}

/**
 * Parses a SHACL Turtle document into a flat list of property shapes: the `sh:property` blocks
 * of every `sh:NodeShape` whose `sh:targetClass` is in `targetClasses` (a schema's own
 * `target_classes`, already known to the caller — see `SchemaService`/`MetadataSchemaSummary` in
 * `fair-data-point-client`). Sorted by `sh:order` (properties without one sort last, in document
 * order among themselves).
 */
export function parsePropertyShapes(
  shaclTurtle: string,
  targetClasses: readonly string[],
): PropertyShape[] {
  const store = new Store(new Parser().parse(shaclTurtle));
  return propertiesOfShapes(store, shapesTargeting(store, targetClasses));
}

/** The node shapes in `store` whose `sh:targetClass` is one of `targetClasses`. */
export function shapesTargeting(store: Store, targetClasses: readonly string[]): Term[] {
  const targetSet = new Set(targetClasses);
  return store
    .getQuads(null, namedNode(`${SH}targetClass`), null, null)
    .filter((candidate) => targetSet.has(candidate.object.value))
    .map((candidate) => candidate.subject);
}

/** The `sh:property` blocks of `shapeSubjects`, one per path, in `sh:order`. */
export function propertiesOfShapes(store: Store, shapeSubjects: readonly Term[]): PropertyShape[] {
  const lists = store.extractLists();
  const shapes: PropertyShape[] = [];
  for (const shapeSubject of shapeSubjects) {
    for (const propertyQuad of store.getQuads(
      shapeSubject,
      namedNode(`${SH}property`),
      null,
      null,
    )) {
      shapes.push(parseOnePropertyShape(store, lists, propertyQuad.object));
    }
  }

  return mergeByPath(shapes).sort(
    (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * One shape per property path. A vocabulary schema like DCAT-AP gives one class several node
 * shapes (the base shape plus each profile's), each restating the same path with its own
 * constraints; the form keeps a single value list per path, so listing every restatement only
 * renders the same field several times over. SHACL treats all of a path's shapes as a
 * conjunction, so the merged constraint is the strictest: the larger `minCount`, the smaller
 * `maxCount`, and for everything else the first shape that states it.
 */
function mergeByPath(shapes: readonly PropertyShape[]): PropertyShape[] {
  const merged = new Map<string, PropertyShape>();
  for (const shape of shapes) {
    const existing = merged.get(shape.path);
    if (existing === undefined) {
      merged.set(shape.path, shape);
      continue;
    }
    merged.set(shape.path, {
      path: existing.path,
      name: existing.name ?? shape.name,
      datatype: existing.datatype ?? shape.datatype,
      nodeKind: strictestNodeKind(existing.nodeKind, shape.nodeKind),
      in: existing.in ?? shape.in,
      minCount: maxOfPresent(existing.minCount, shape.minCount),
      maxCount: minOfPresent(existing.maxCount, shape.maxCount),
      order: existing.order ?? shape.order,
      editor: existing.editor ?? shape.editor,
      node: existing.node ?? shape.node ?? null,
      class: existing.class ?? shape.class ?? null,
    });
  }
  return [...merged.values()];
}

/** The kinds of node each `sh:nodeKind` allows. */
const NODE_KIND_MEMBERS: ReadonlyMap<string, readonly string[]> = new Map([
  ['BlankNode', ['BlankNode']],
  ['IRI', ['IRI']],
  ['Literal', ['Literal']],
  ['BlankNodeOrIRI', ['BlankNode', 'IRI']],
  ['BlankNodeOrLiteral', ['BlankNode', 'Literal']],
  ['IRIOrLiteral', ['IRI', 'Literal']],
]);

/**
 * The node kind a value must have to meet both `a` and `b`: what both allow. Health-RI says a
 * theme is an `sh:IRI`, DCAT-AP that it is an `sh:BlankNodeOrIRI`; together it must be an IRI.
 * Falls back to `a` for a kind this does not know, or two that allow nothing in common (the
 * schemas then contradict each other, which validation will report).
 */
function strictestNodeKind(a: string | null, b: string | null): string | null {
  if (a === null || b === null || a === b) {
    return a ?? b;
  }
  const allowedByA = NODE_KIND_MEMBERS.get(a);
  const allowedByB = NODE_KIND_MEMBERS.get(b);
  if (allowedByA === undefined || allowedByB === undefined) {
    return a;
  }
  const both = allowedByA.filter((kind) => allowedByB.includes(kind));
  const match = [...NODE_KIND_MEMBERS].find(
    ([, members]) => members.length === both.length && members.every((kind) => both.includes(kind)),
  );
  return match?.[0] ?? a;
}

function maxOfPresent(a: number | null, b: number | null): number | null {
  return a === null || b === null ? (a ?? b) : Math.max(a, b);
}

function minOfPresent(a: number | null, b: number | null): number | null {
  return a === null || b === null ? (a ?? b) : Math.min(a, b);
}

/** A class a schema can build a form for, with how much that form would ask for. */
export interface TargetClassSummary {
  readonly targetClass: string;
  /** How many properties (one per path) the class's form has. */
  readonly fieldCount: number;
  /** How many of those must have a value (`sh:minCount` of at least 1). */
  readonly requiredCount: number;
}

/**
 * The target classes that have a form to build (at least one property shape of their own),
 * richest first and otherwise in schema order. A vendored vocabulary like DCAT-AP declares dozens
 * of classes, most of them small helpers (a period of time has two fields); ordering by how much
 * each one describes puts the main resource types (Dataset, Catalog, ...) ahead of those helpers
 * wherever a default has to be picked, instead of whichever class the document lists first.
 */
export function describeTargetClasses(
  shaclTurtle: string,
  targetClasses: readonly string[],
): TargetClassSummary[] {
  return targetClasses
    .map((targetClass, index) => {
      const shapes = parsePropertyShapes(shaclTurtle, [targetClass]);
      return {
        targetClass,
        index,
        fieldCount: shapes.length,
        requiredCount: shapes.filter((shape) => (shape.minCount ?? 0) >= 1).length,
      };
    })
    .filter(({ fieldCount }) => fieldCount > 0)
    .sort((a, b) => b.fieldCount - a.fieldCount || a.index - b.index)
    .map(({ targetClass, fieldCount, requiredCount }) => ({
      targetClass,
      fieldCount,
      requiredCount,
    }));
}

/**
 * Every class a shapes graph has a node shape for (its `sh:targetClass` values), in document
 * order: the candidates `describeTargetClasses` ranks, for a graph merged from several schemas,
 * where no one schema's own list of classes covers them all.
 */
export function targetClassesOf(shaclTurtle: string): string[] {
  const store = new Store(new Parser().parse(shaclTurtle));
  return [
    ...new Set(
      store
        .getQuads(null, namedNode(`${SH}targetClass`), null, null)
        .map((quad) => quad.object.value),
    ),
  ];
}

/** [`describeTargetClasses`]'s order, as just the class IRIs. */
export function rankTargetClasses(shaclTurtle: string, targetClasses: readonly string[]): string[] {
  return describeTargetClasses(shaclTurtle, targetClasses).map(({ targetClass }) => targetClass);
}
