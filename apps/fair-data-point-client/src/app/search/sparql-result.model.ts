/** One bound value in a SPARQL results row — the W3C SPARQL 1.1 Query Results JSON Format's own field names, not invented here. */
export interface SparqlBindingValue {
  type: 'uri' | 'literal' | 'bnode';
  value: string;
  datatype?: string;
  'xml:lang'?: string;
}

interface SparqlJsonResults {
  head: { vars?: string[] };
  results?: { bindings: Record<string, SparqlBindingValue>[] };
  boolean?: boolean;
}

export type SparqlViewResult =
  | { kind: 'bindings'; vars: string[]; bindings: Record<string, SparqlBindingValue>[] }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'raw'; text: string };

/**
 * Interprets a `/search/sparql` response body. SELECT queries produce `results.bindings`, ASK
 * queries produce a bare `boolean` — both per the SPARQL 1.1 JSON results spec, requested via
 * `SparqlMediaType.resultsJson`. A CONSTRUCT/DESCRIBE query instead gets back an RDF graph
 * serialization (not JSON at all, since the server only recognizes a fixed set of negotiable
 * media types and we only ever ask for the JSON one) — `JSON.parse` throwing is exactly how
 * that case is told apart from a genuine results body, and it's shown as raw text rather than
 * treated as an error.
 */
export function parseSparqlResult(raw: string): SparqlViewResult {
  try {
    const json = JSON.parse(raw) as SparqlJsonResults;
    if (json.results?.bindings) {
      return { kind: 'bindings', vars: json.head.vars ?? [], bindings: json.results.bindings };
    }
    if (typeof json.boolean === 'boolean') {
      return { kind: 'boolean', value: json.boolean };
    }
  } catch {
    // Not JSON - see the doc comment above.
  }
  return { kind: 'raw', text: raw };
}
