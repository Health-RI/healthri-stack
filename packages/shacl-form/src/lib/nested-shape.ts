import { DataFactory, Parser, Store } from 'n3';
import type { PropertyShape } from './property-shape';
import { propertiesOfShapes, shapesTargeting } from './property-shape';

const { namedNode } = DataFactory;

const SH = 'http://www.w3.org/ns/shacl#';

/**
 * The record a property's value is described by (a publisher's organisation, a contact point):
 * what to type the record as, and the fields it has. A schema says so in one of two ways, and
 * the two profiles this Metadata Point serves each use one: Health-RI points at a node shape
 * (`sh:node hri:AgentShape`), DCAT-AP names a class (`sh:class foaf:Agent`), whose node shapes
 * then describe it. A record typed with the node shape's own target class and holding its fields
 * satisfies both.
 */
export interface NestedShape {
  /** The `rdf:type` the record is given: the node shape's `sh:targetClass`, else `sh:class`. */
  readonly typeIri: string | null;
  /** The record's own fields, one per path, in `sh:order`. */
  readonly shapes: readonly PropertyShape[];
}

/**
 * The nested record each of `shapes` describes its value with, keyed by property path, for the
 * properties that have one. A property whose `sh:node`/`sh:class` describes no fields (a class
 * no shape targets, such as `skos:Concept` in a vocabulary schema) is left out: its value is a
 * reference to something described elsewhere, entered as a web address, not a record to fill in.
 * One level only: the fields of a nested record are themselves plain fields, so a record inside a
 * record is entered as a web address.
 */
export function parseNestedShapes(
  shaclTurtle: string,
  shapes: readonly PropertyShape[],
): ReadonlyMap<string, NestedShape> {
  const candidates = shapes.filter((shape) => shape.node || shape.class);
  const nested = new Map<string, NestedShape>();
  if (candidates.length === 0) {
    return nested;
  }
  const store = new Store(new Parser().parse(shaclTurtle));
  for (const shape of candidates) {
    const resolved = resolve(store, shape);
    if (resolved !== null) {
      nested.set(shape.path, resolved);
    }
  }
  return nested;
}

function resolve(store: Store, shape: PropertyShape): NestedShape | null {
  if (shape.node) {
    const nodeShape = namedNode(shape.node);
    const fields = propertiesOfShapes(store, [nodeShape]);
    if (fields.length > 0) {
      const targetClass = store.getObjects(nodeShape, namedNode(`${SH}targetClass`), null)[0];
      return { typeIri: targetClass?.value ?? shape.class ?? null, shapes: fields };
    }
  }
  if (shape.class) {
    const fields = propertiesOfShapes(store, shapesTargeting(store, [shape.class]));
    if (fields.length > 0) {
      return { typeIri: shape.class, shapes: fields };
    }
  }
  return null;
}
