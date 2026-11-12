import { DataFactory, Parser, Store } from 'n3';
import type { Quad_Subject } from 'n3';

const { namedNode } = DataFactory;

export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

/** A parsed Turtle document and the prefixes it declared. */
export interface ParsedDocument {
  readonly store: Store;
  readonly prefixes: Record<string, string>;
}

export function parseDocument(turtle: string): ParsedDocument {
  const prefixEntries: [string, string][] = [];
  // No quad callback: n3 then parses synchronously and returns the quads (a callback makes it
  // deliver them asynchronously), while the prefix callback still fires as prefixes are read.
  const quads = new Parser().parse(turtle, null, (prefix, iri) => {
    prefixEntries.push([prefix, iri.value]);
  });
  return { store: new Store(quads), prefixes: Object.fromEntries(prefixEntries) };
}

/** Whether any triple in `store` has `subject` as its object. */
export function isReferenced(store: Store, subject: Quad_Subject): boolean {
  return store.getQuads(null, null, subject, null).length > 0;
}

/**
 * Every subject typed `targetClass`, root-first: a subject nothing else in the document points
 * at is the resource itself, while one that is another node's object (a dataset's licence or
 * publisher, say) is only a description of something the resource refers to. Without this
 * ordering a document that mentions a `dct:LicenseDocument` is indistinguishable from one that
 * *is* a licence document, and the edit form opens for the wrong node.
 */
export function subjectsOfClass(store: Store, targetClass: string): Quad_Subject[] {
  const subjects = store
    .getQuads(null, namedNode(RDF_TYPE), namedNode(targetClass), null)
    .map((typeQuad) => typeQuad.subject);
  return [
    ...subjects.filter((subject) => !isReferenced(store, subject)),
    ...subjects.filter((subject) => isReferenced(store, subject)),
  ];
}

/**
 * The node a document is about when no class is known: the first typed subject nothing else
 * points at, falling back to the first typed subject when every one is referenced.
 */
export function rootSubject(store: Store): Quad_Subject | null {
  const typed = store.getQuads(null, namedNode(RDF_TYPE), null, null).map((quad) => quad.subject);
  return typed.find((subject) => !isReferenced(store, subject)) ?? typed[0] ?? null;
}
