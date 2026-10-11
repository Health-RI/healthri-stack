import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { type FilterRow, FilterOperator, isFilterRowComplete } from '@health-ri/search-builder';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type {
  SearchFilter,
  SearchOrigin,
  SearchRequest,
  SearchResponse,
  SearchResult,
} from './catalog-search.model';
import type { SourceReport } from './search-fields.model';

/**
 * Running a federated search and reading its answer. The server checks a search against what the
 * sources declare and runs it (see `federated-catalog-server`'s `search.rs`); this only turns the
 * search builder's rows into a request and picks what to show from the response.
 */
@Service()
export class CatalogSearchService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** The filters the rows say; a row that isn't complete yet is left out rather than an error. */
  filtersFrom(rows: readonly FilterRow[]): SearchFilter[] {
    return rows.filter(isFilterRowComplete).map((row) => ({
      // `isFilterRowComplete` has checked that a field and an operator are chosen.
      field_path: row.fieldPath ?? '',
      operator: row.operator ?? FilterOperator.Equals,
      value: row.value.trim(),
      value_to: row.operator === FilterOperator.Between ? row.valueTo.trim() : null,
    }));
  }

  search(filters: readonly SearchFilter[]): Observable<SearchResponse> {
    const request: SearchRequest = { filters: [...filters] };
    return this.http.post<SearchResponse>(`${this.config.apiBaseUrl}/api/search`, request);
  }

  /** The FAIR Data Points the results were found at, by label. */
  origins(results: readonly SearchResult[]): SearchOrigin[] {
    const byBaseUrl = new Map<string, SearchOrigin>();
    for (const origin of results.flatMap((result) => result.found_at)) {
      byBaseUrl.set(origin.base_url, origin);
    }
    return [...byBaseUrl.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  /** The results found at an FDP that isn't hidden (`hidden` holds base URLs). */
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
