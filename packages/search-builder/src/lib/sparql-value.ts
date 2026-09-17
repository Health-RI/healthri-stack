/** Escapes a string for embedding inside a double-quoted SPARQL string literal. */
export function escapeSparqlStringLiteral(term: string): string {
  return term
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\t', '\\t');
}

const ABSOLUTE_IRI_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Wraps `iri` as a SPARQL IRI term (`<...>`). Throws on a value that isn't an absolute IRI, so a
 * malformed filter value fails query construction outright rather than silently producing SPARQL
 * that matches nothing (a bare relative string interpreted as a literal instead of the IRI it was
 * meant to be).
 */
export function sparqlIriTerm(iri: string): string {
  if (!ABSOLUTE_IRI_PATTERN.test(iri)) {
    throw new Error(`not an absolute IRI: ${iri}`);
  }
  return `<${iri.replaceAll('>', '%3E')}>`;
}

/** Emits `value` as a typed SPARQL literal, e.g. `sparqlTypedLiteral('2024-01-01', xsdDate)` -> `"2024-01-01"^^<...#date>`. */
export function sparqlTypedLiteral(value: string, datatype: string): string {
  return `"${escapeSparqlStringLiteral(value)}"^^${sparqlIriTerm(datatype)}`;
}
