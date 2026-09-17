import { Service, inject } from '@angular/core';
import { escapeSparqlStringLiteral } from '@health-ri/search-builder';
import { forkJoin, map, type Observable } from 'rxjs';
import { SearchService } from '../search/search.service';
import { resourceIdsFromGraphBindings } from './resource-graph.util';
import { ResourceService } from './resource.service';
import type { ResourceSummary } from './resource.model';

function resourceSearchQuery(term: string): string {
  const escaped = escapeSparqlStringLiteral(term);
  return `SELECT DISTINCT ?g WHERE { GRAPH ?g { ?subject ?predicate ?value . FILTER(CONTAINS(LCASE(STR(?value)), LCASE("${escaped}"))) } }`;
}

@Service()
export class ResourceSearchService {
  private readonly resourceService = inject(ResourceService);
  private readonly searchService = inject(SearchService);

  /** Lists resources (optionally scoped to `schemaId`) matching `query`, or all of them if empty. */
  list(schemaId?: string, query?: string): Observable<ResourceSummary[]> {
    const resources = this.resourceService.list(schemaId === undefined ? undefined : [schemaId]);
    const term = query?.trim() ?? '';
    if (!term) {
      return resources;
    }

    return forkJoin({
      resources,
      matches: this.searchService.query(resourceSearchQuery(term)),
    }).pipe(
      map(({ resources: summaries, matches }) =>
        summaries.filter((resource) => resourceIdsFromGraphBindings(matches).has(resource.id)),
      ),
    );
  }
}
