import { escapeSparqlStringLiteral, sparqlIriTerm } from './sparql-value';

const DEFAULT_SUGGESTION_LIMIT = 20;

/**
 * A `SELECT DISTINCT` over the real values already present for `fieldPath` across
 * `graphIris`, optionally narrowed to those containing `prefix` — used to power a value-input
 * autocomplete for fields with no `sh:in` enumeration to draw from, so the user picks among
 * values that actually exist instead of guessing an exact match blind.
 */
export function buildValueSuggestionQuery(
  fieldPath: string,
  prefix: string,
  graphIris: readonly string[],
  limit: number = DEFAULT_SUGGESTION_LIMIT,
): string {
  const pathTerm = sparqlIriTerm(fieldPath);
  const values = graphIris.map((iri) => sparqlIriTerm(iri)).join(' ');
  const trimmedPrefix = prefix.trim();
  const filter =
    trimmedPrefix === ''
      ? ''
      : ` FILTER(CONTAINS(LCASE(STR(?value)), LCASE("${escapeSparqlStringLiteral(trimmedPrefix)}")))`;
  return (
    `SELECT DISTINCT ?value WHERE { VALUES ?g { ${values} } ` +
    `GRAPH ?g { ?resource ${pathTerm} ?value }${filter} } LIMIT ${limit}`
  );
}

interface SparqlSuggestionResults {
  results?: { bindings?: { value?: { value: string } }[] };
}

/** Parses a SPARQL 1.1 JSON results body's `?value` bindings into a plain, order-preserving list. */
export function parseValueSuggestions(raw: string): string[] {
  try {
    const json = JSON.parse(raw) as SparqlSuggestionResults;
    return (json.results?.bindings ?? [])
      .map((binding) => binding.value?.value)
      .filter((value): value is string => value !== undefined);
  } catch {
    return [];
  }
}
