import { DataFactory, Parser, Store, Writer } from 'n3';
import type { Literal, NamedNode, Quad_Subject } from 'n3';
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

interface ParsedDocument {
  readonly store: Store;
  readonly prefixes: Record<string, string>;
}

function parseDocument(turtle: string): ParsedDocument {
  const prefixEntries: [string, string][] = [];
  // No quad callback: n3 then parses synchronously and returns the quads (a callback makes it
  // deliver them asynchronously), while the prefix callback still fires as prefixes are read.
  const quads = new Parser().parse(turtle, null, (prefix, iri) => {
    prefixEntries.push([prefix, iri.value]);
  });
  return { store: new Store(quads), prefixes: Object.fromEntries(prefixEntries) };
}

/**
 * Every subject typed `targetClass`, root-first: a subject nothing else in the document points
 * at is the resource itself, while one that is another node's object (a dataset's licence or
 * publisher, say) is only a description of something the resource refers to. Without this
 * ordering a document that mentions a `dct:LicenseDocument` is indistinguishable from one that
 * *is* a licence document, and the edit form opens for the wrong node.
 */
function subjectsOfClass(store: Store, targetClass: string): Quad_Subject[] {
  const subjects = store
    .getQuads(null, namedNode(RDF_TYPE), namedNode(targetClass), null)
    .map((typeQuad) => typeQuad.subject);
  const isReferenced = (subject: Quad_Subject): boolean =>
    store.getQuads(null, null, subject, null).length > 0;
  return [...subjects.filter((s) => !isReferenced(s)), ...subjects.filter(isReferenced)];
}

/**
 * Parses an existing resource's Turtle document and reads one value array per property path —
 * the prefill path for editing an existing resource. `null` (not an error) if no subject with
 * `rdf:type targetClass` exists in the document yet, the same "degrade, don't throw" approach
 * `PropertyShape` parsing uses for constructs it doesn't fully support.
 *
 * Blank-node objects (a `dcat:contactPoint [ ... ]`, say) are not form values: a flat text field
 * can't represent a nested node, so they're left out here and `valuesToRdf` carries them through
 * untouched rather than the form pretending to own them.
 */
export function valuesFromRdf(
  turtle: string,
  targetClass: string,
  shapes: readonly PropertyShape[],
): { subject: string; values: PropertyValues } | null {
  const { store } = parseDocument(turtle);
  const subject = subjectsOfClass(store, targetClass)[0];
  if (subject === undefined || subject.termType !== 'NamedNode') {
    return null;
  }

  const values: PropertyValues = {};
  for (const shape of shapes) {
    const objects = store
      .getObjects(subject, namedNode(shape.path), null)
      .filter((object) => object.termType !== 'BlankNode');
    if (objects.length > 0) {
      values[shape.path] = objects.map((object) => object.value);
    }
  }

  return { subject: subject.value, values };
}

/**
 * Which of several candidate target classes an existing resource actually is: the first candidate
 * (in the given order) that its *root* subject declares itself as, falling back to any subject
 * of a candidate class only if no root matches, or `null` if it matches none. Needed once a
 * schema declares more than one target class with its own property shapes (e.g. a vendored
 * vocabulary like DCAT-AP, which covers Dataset, Distribution, Catalog, and more in one
 * document): editing an existing resource must render the form for whichever of those it
 * actually is, not for a node it merely mentions.
 */
export function detectResourceType(
  turtle: string,
  candidateTargetClasses: readonly string[],
): string | null {
  const { store } = parseDocument(turtle);
  const isReferenced = (subject: Quad_Subject): boolean =>
    store.getQuads(null, null, subject, null).length > 0;
  const rootMatch = candidateTargetClasses.find((candidate) =>
    subjectsOfClass(store, candidate).some((subject) => !isReferenced(subject)),
  );
  return (
    rootMatch ??
    candidateTargetClasses.find((candidate) => subjectsOfClass(store, candidate).length > 0) ??
    null
  );
}

function toObjectTerm(value: string, shape: PropertyShape): NamedNode | Literal {
  if (shape.nodeKind === 'IRI') {
    return namedNode(value);
  }
  return shape.datatype !== null ? literal(value, namedNode(shape.datatype)) : literal(value);
}

/**
 * Serializes the form's current values into a Turtle document: the `rdf:type` triple plus one
 * triple per non-empty value. `subjectIri` is minted fresh (`urn:uuid:...`, see
 * `crypto.randomUUID()` at the call site) for a new resource, or the subject `valuesFromRdf`
 * found when editing an existing one, so a partial edit doesn't invent a new identity each save.
 *
 * When editing, pass the document being edited as `existingTurtle`. The form only owns the
 * subject's non-blank-node values for the paths it has shapes for; everything else - other
 * nodes (publisher, licence, ...), nested blank nodes, properties the schema has no shape for,
 * extra `rdf:type`s, and the prefixes - is carried through unchanged. A value the user did not
 * change also keeps its original term, so a language tag (`"..."@en`) survives a round trip.
 */
export function valuesToRdf(
  subjectIri: string,
  targetClass: string,
  shapes: readonly PropertyShape[],
  values: PropertyValues,
  existingTurtle?: string,
): string {
  const { store, prefixes } =
    existingTurtle === undefined
      ? { store: new Store(), prefixes: {} }
      : parseDocument(existingTurtle);
  const subject = namedNode(subjectIri);

  if (store.countQuads(subject, namedNode(RDF_TYPE), namedNode(targetClass), null) === 0) {
    store.addQuad(quad(subject, namedNode(RDF_TYPE), namedNode(targetClass)));
  }

  for (const shape of shapes) {
    const predicate = namedNode(shape.path);
    const previous = store
      .getQuads(subject, predicate, null, null)
      .filter((existing) => existing.object.termType !== 'BlankNode');
    const originalTerms = new Map(previous.map((existing) => [existing.object.value, existing]));
    store.removeQuads(previous);

    for (const value of values[shape.path] ?? []) {
      if (value.trim().length === 0) {
        continue;
      }
      const original = originalTerms.get(value);
      store.addQuad(
        original === undefined ? quad(subject, predicate, toObjectTerm(value, shape)) : original,
      );
    }
  }

  const writer = new Writer({ format: 'text/turtle', prefixes });
  writer.addQuads(store.getQuads(null, null, null, null));
  let result = '';
  writer.end((error: Error | null, output: string) => {
    if (error) {
      throw error;
    }
    result = output;
  });
  return result;
}
