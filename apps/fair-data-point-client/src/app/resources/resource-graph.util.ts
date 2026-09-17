import { parseSparqlResult } from '../search/sparql-result.model';

/** The `GRAPH` IRI prefix this server's own indexer uses for every resource's document — see `rdf_index.rs::resource_graph_iri` server-side. */
export const RESOURCE_GRAPH_PREFIX = 'urn:fair-data-point:resources:';

export function resourceGraphIri(resourceId: string): string {
  return `${RESOURCE_GRAPH_PREFIX}${resourceId}`;
}

/** Extracts resource ids from a SPARQL `SELECT ?g` response's graph-IRI bindings, ignoring any non-resource graph. */
export function resourceIdsFromGraphBindings(raw: string): Set<string> {
  const result = parseSparqlResult(raw);
  if (result.kind !== 'bindings') {
    return new Set();
  }

  return new Set(
    result.bindings
      .map((binding) => binding['g']?.value)
      .filter((graph): graph is string => graph?.startsWith(RESOURCE_GRAPH_PREFIX) === true)
      .map((graph) => graph.slice(RESOURCE_GRAPH_PREFIX.length)),
  );
}
