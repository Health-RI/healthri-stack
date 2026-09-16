import { DataFactory, Parser, Store } from 'n3';
import type { Quad_Subject, Term } from 'n3';

const { namedNode } = DataFactory;

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SH = 'http://www.w3.org/ns/shacl#';

/**
 * One `sh:property` constraint on a {@link ShapeGraphNode}, flattened for display.
 *
 * Deliberately limited to what real schemas in this repo actually use (checked against
 * `tools/seed-data/fixtures/schemas/`): `sh:path` plus either `sh:class` or `sh:datatype` (never
 * both), `sh:node`, and cardinality. `sh:and`/`sh:or`/`sh:not`/`sh:xone` composition, SPARQL-based
 * constraints, and `sh:qualifiedValueShape` aren't represented — a property using one of those
 * still gets a row (with `valueType`/`targetShapeId` left `null`), matching `shacl-form`'s own
 * "never silently drop a property" precedent, rather than this package's README claiming full
 * SHACL coverage it doesn't have.
 */
export interface ShapeGraphProperty {
  path: string;
  /** The `sh:class` or `sh:datatype` IRI, if either is declared. */
  valueType: string | null;
  minCount: number | null;
  maxCount: number | null;
  /**
   * The `id` of another {@link ShapeGraphNode} in this same graph that this property's value
   * conforms to — set only when that reference actually resolves within this document (a
   * `sh:node` pointing at a shape defined here, or a `sh:class` matching another shape's own
   * `sh:targetClass`), so an edge can be drawn between the two shape boxes. `null` when the
   * property's value type is a plain datatype, or references a shape/class this document doesn't
   * itself define (most of DCAT-AP's own external vocabulary terms, for instance).
   */
  targetShapeId: string | null;
}

export interface ShapeGraphNode {
  /** The `sh:NodeShape`'s own subject IRI. */
  id: string;
  /** `sh:name`, if present, else the subject IRI's local name. */
  label: string;
  targetClasses: string[];
  properties: ShapeGraphProperty[];
}

export interface ShapeGraphEdge {
  fromShapeId: string;
  toShapeId: string;
  /** The property path that produced this edge — shown as the edge's own label. */
  path: string;
}

export interface ShapeGraph {
  nodes: ShapeGraphNode[];
  edges: ShapeGraphEdge[];
}

interface RawProperty {
  path: string;
  sClass: string | null;
  sDatatype: string | null;
  sNode: string | null;
  minCount: number | null;
  maxCount: number | null;
}

interface RawNode {
  id: string;
  label: string;
  targetClasses: string[];
  properties: RawProperty[];
}

/**
 * The last `#`/`/`/`:`-separated segment of `iri` - e.g. `Dataset` from
 * `http://www.w3.org/ns/dcat#Dataset`, or `AgentShape` from `urn:test:AgentShape` (this repo's
 * e2e fixtures use `urn:` IRIs, which have no `/` or `#` at all, only `:`).
 */
function localName(iri: string): string {
  const splitIndex = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'), iri.lastIndexOf(':'));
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

function allValues(store: Store, subject: Term, predicate: string): string[] {
  return store.getQuads(subject, namedNode(predicate), null, null).map((quad) => quad.object.value);
}

function parseRawProperty(store: Store, property: Term): RawProperty {
  return {
    path: singleValue(store, property, `${SH}path`) ?? '',
    sClass: singleValue(store, property, `${SH}class`),
    sDatatype: singleValue(store, property, `${SH}datatype`),
    sNode: singleValue(store, property, `${SH}node`),
    minCount: parseIntOrNull(singleValue(store, property, `${SH}minCount`)),
    maxCount: parseIntOrNull(singleValue(store, property, `${SH}maxCount`)),
  };
}

function parseRawNode(store: Store, subject: Quad_Subject): RawNode {
  const properties = store
    .getQuads(subject, namedNode(`${SH}property`), null, null)
    .map((quad) => parseRawProperty(store, quad.object));

  return {
    id: subject.value,
    label: singleValue(store, subject, `${SH}name`) ?? localName(subject.value),
    targetClasses: allValues(store, subject, `${SH}targetClass`),
    properties,
  };
}

/**
 * Parses a SHACL Turtle document into every `sh:NodeShape` it declares, each with its own
 * `sh:property` constraints, plus the edges between shapes those properties imply (via `sh:node`,
 * or `sh:class` matching another shape's `sh:targetClass`) — the graph a diagram renders.
 */
export function parseShapeGraph(shaclTurtle: string): ShapeGraph {
  const store = new Store(new Parser().parse(shaclTurtle));

  const rawNodes = store
    .getQuads(null, namedNode(RDF_TYPE), namedNode(`${SH}NodeShape`), null)
    .map((quad) => parseRawNode(store, quad.subject));

  const nodeIds = new Set(rawNodes.map((node) => node.id));
  const targetClassToShapeId = new Map<string, string>();
  for (const node of rawNodes) {
    for (const targetClass of node.targetClasses) {
      targetClassToShapeId.set(targetClass, node.id);
    }
  }

  const edges: ShapeGraphEdge[] = [];
  const nodes: ShapeGraphNode[] = rawNodes.map((rawNode) => ({
    id: rawNode.id,
    label: rawNode.label,
    targetClasses: rawNode.targetClasses,
    properties: rawNode.properties.map((raw) => {
      const targetShapeId =
        (raw.sNode !== null && nodeIds.has(raw.sNode) ? raw.sNode : null) ??
        (raw.sClass !== null ? (targetClassToShapeId.get(raw.sClass) ?? null) : null);
      if (targetShapeId !== null) {
        edges.push({ fromShapeId: rawNode.id, toShapeId: targetShapeId, path: raw.path });
      }
      return {
        path: raw.path,
        valueType: raw.sClass ?? raw.sDatatype,
        minCount: raw.minCount,
        maxCount: raw.maxCount,
        targetShapeId,
      };
    }),
  }));

  return { nodes, edges };
}
