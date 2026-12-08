import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import {
  FacetKind,
  type FacetSearch,
  type FilterField,
  deriveFacetWidget,
  facetKindOf,
} from '@health-ri/search-builder';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type {
  SearchFacet,
  SearchOrigin,
  SearchRequest,
  SearchResponse,
  SearchResult,
} from './catalog-search.model';
import type { SourceReport } from './search-fields.model';

/**
 * Running a federated search and reading its answer. The server checks a search against what the
 * sources declare and runs it (see `federated-catalog-server`'s `search.rs`); this only turns the
 * facet panel's search into a request and picks what to show from the response.
 */
@Service()
export class CatalogSearchService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /**
   * The request a faceted search makes. A search read from a URL can name a field no source
   * declares any more, or filter one the wrong way (a source's schema changed since the link was
   * made); such a selection is left out instead of failing the whole search.
   */
  requestFor(search: FacetSearch, fields: readonly FilterField[]): SearchRequest {
    const kinds = new Map(
      fields.map((field) => [
        field.path,
        facetKindOf(deriveFacetWidget(field.representativeShape)),
      ]),
    );
    const facets = search.selections
      .filter((selection) => kinds.get(selection.fieldPath) === selection.kind)
      .map((selection): SearchFacet =>
        selection.kind === FacetKind.Values
          ? { kind: 'values', field_path: selection.fieldPath, values: [...selection.values] }
          : {
              kind: 'range',
              field_path: selection.fieldPath,
              from: selection.from === '' ? null : selection.from,
              to: selection.to === '' ? null : selection.to,
            },
      );
    const text = search.text.trim();
    return { text: text === '' ? null : text, facets };
  }

  search(request: SearchRequest): Observable<SearchResponse> {
    return this.http.post<SearchResponse>(`${this.config.apiBaseUrl}/api/search`, request);
  }

  /** The Metadata Points the results were found at, by label. */
  origins(results: readonly SearchResult[]): SearchOrigin[] {
    const byBaseUrl = new Map<string, SearchOrigin>();
    for (const origin of results.flatMap((result) => result.found_at)) {
      byBaseUrl.set(origin.base_url, origin);
    }
    return [...byBaseUrl.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  /** The results found at a Metadata Point that isn't hidden (`hidden` holds base URLs). */
  visible(results: readonly SearchResult[], hidden: ReadonlySet<string>): SearchResult[] {
    return results.filter((result) =>
      result.found_at.some((origin) => !hidden.has(origin.base_url)),
    );
  }

  /** Every source, nested ones included, that didn't answer. */
  unanswered(reports: readonly SourceReport[]): SourceReport[] {
    return reports.flatMap((report) => [
      ...(report.status === 'answered' ? [] : [report]),
      ...this.unanswered(report.children),
    ]);
  }
}
