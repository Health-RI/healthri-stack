import { Service, inject } from '@angular/core';
import { forkJoin, map, type Observable } from 'rxjs';
import { parseSparqlResult } from '../search/sparql-result.model';
import { SearchService } from '../search/search.service';
import { ResourceService } from './resource.service';
import type { ResourceSummary } from './resource.model';

const RESOURCE_GRAPH_PREFIX = 'urn:fair-data-point:resources:';

function escapeSparqlStringLiteral(term: string): string {
  return term
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\t', '\\t');
}

function resourceSearchQuery(term: string): string {
  const escaped = escapeSparqlStringLiteral(term);
  return `SELECT DISTINCT ?g WHERE { GRAPH ?g { ?subject ?predicate ?value . FILTER(CONTAINS(LCASE(STR(?value)), LCASE("${escaped}"))) } }`;
}

function matchingResourceIds(raw: string): Set<string> {
  const result = parseSparqlResult(raw);
  if (result.kind !== 'bindings') {
    return new Set();
  }

  return new Set(
    result.bindings
      .map((binding) => binding['g']?.value)
      .filter((graph): graph is string => graph?.startsWith(RESOURCE_GRAPH_PREFIX))
      .map((graph) => graph.slice(RESOURCE_GRAPH_PREFIX.length)),
  );
}

@Service()
export class ResourceSearchService {
  private readonly resourceService = inject(ResourceService);
  private readonly searchService = inject(SearchService);

  /** Lists resources (optionally scoped to `schemaId`) matching `query`, or all of them if empty. */
  list(schemaId?: string, query?: string): Observable<ResourceSummary[]> {
    const resources = this.resourceService.list(schemaId);
    const term = query?.trim() ?? '';
    if (!term) {
      return resources;
    }

    return forkJoin({
      resources,
      matches: this.searchService.query(resourceSearchQuery(term)),
    }).pipe(
      map(({ resources: summaries, matches }) =>
        summaries.filter((resource) => matchingResourceIds(matches).has(resource.id)),
      ),
    );
  }
}