import { DataFactory, Parser, Store, Writer } from 'n3';
import type { Literal, NamedNode } from 'n3';
import type { PropertyShape } from './property-shape';

const { namedNode, literal, quad } = DataFactory;

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

/**
 * One property path's current value(s), keyed by `PropertyShape.path`. `Partial` because a path
 * with no values yet (or never touched) is genuinely absent, not an empty array — callers
 * already read it as `values[path] ?? []`/`?? ['']`, so this makes that fallback type-checked
 * rather than merely defensive.
 */
export type PropertyValues = Partial<Record<string, string[]>>;

/**
 * Parses an existing resource's Turtle document and reads one value array per property path —
 * the prefill path for editing an existing resource. `null` (not an error) if no subject with
 * `rdf:type targetClass` exists in the document yet, the same "degrade, don't throw" approach
 * `PropertyShape` parsing uses for constructs it doesn't fully support.
 */
export function valuesFromRdf(
  turtle: string,
  targetClass: string,
  shapes: readonly PropertyShape[],
): { subject: string; values: PropertyValues } | null {
  const store = new Store(new Parser().parse(turtle));
  const subjectQuad = store.getQuads(null, namedNode(RDF_TYPE), namedNode(targetClass), null)[0];
  if (subjectQuad === undefined) {
    return null;
  }

  const values: PropertyValues = {};
  for (const shape of shapes) {
    const propertyQuads = store.getQuads(subjectQuad.subject, namedNode(shape.path), null, null);
    if (propertyQuads.length > 0) {
      values[shape.path] = propertyQuads.map((propertyQuad) => propertyQuad.object.value);
    }
  }

  return { subject: subjectQuad.subject.value, values };
}

/**
 * Which of several candidate target classes an existing resource actually is, by checking its
 * `rdf:type` triples — the first candidate (in the given order) the document declares itself as,
 * or `null` if it matches none of them. Needed once a schema declares more than one target class
 * with its own property shapes (e.g. a vendored vocabulary like DCAT-AP, which covers Dataset,
 * Distribution, Catalog, and more in one document): editing an existing resource must render the
 * form for whichever of those it actually is, not just default to the first candidate overall.
 */
export function detectResourceType(
  turtle: string,
  candidateTargetClasses: readonly string[],
): string | null {
  const store = new Store(new Parser().parse(turtle));
  return (
    candidateTargetClasses.find(
      (candidate) =>
        store.getQuads(null, namedNode(RDF_TYPE), namedNode(candidate), null).length > 0,
    ) ?? null
  );
}

function toObjectTerm(value: string, shape: PropertyShape): NamedNode | Literal {
  if (shape.nodeKind === 'IRI') {
    return namedNode(value);
  }
  return shape.datatype !== null ? literal(value, namedNode(shape.datatype)) : literal(value);
}

/**
 * Serializes the form's current values into a fresh Turtle document: the `rdf:type` triple plus
 * one triple per non-empty value. `subjectIri` is minted fresh (`urn:uuid:...`, see
 * `crypto.randomUUID()` at the call site) for a new resource, or the subject `valuesFromRdf`
 * found when editing an existing one, so a partial edit doesn't invent a new identity each save.
 */
export function valuesToRdf(
  subjectIri: string,
  targetClass: string,
  shapes: readonly PropertyShape[],
  values: PropertyValues,
): string {
  const writer = new Writer({ format: 'text/turtle' });
  const subject = namedNode(subjectIri);
  writer.addQuad(quad(subject, namedNode(RDF_TYPE), namedNode(targetClass)));

  for (const shape of shapes) {
    for (const value of values[shape.path] ?? []) {
      if (value.trim().length === 0) {
        continue;
      }
      writer.addQuad(quad(subject, namedNode(shape.path), toObjectTerm(value, shape)));
    }
  }

  let result = '';
  writer.end((error: Error | null, output: string) => {
    if (error) {
      throw error;
    }
    result = output;
  });
  return result;
}
