import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { FacetValues, FilterField, NumberBounds } from '@health-ri/search-builder';
import type { FacetValueSource } from '@health-ri/search-builder-ui';
import { type Observable, map } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type { FacetValuesRequest, FacetValuesResponse } from './catalog-search.model';

/** How many values a facet is offered at once; narrowing by text finds the rest. */
export const FACET_VALUES_LIMIT = 50;

/**
 * What the facet panel offers, across every connected source: the server asks each one for the
 * values a field has (or a number field's bounds) and merges them (see
 * `federated-catalog-server`'s `facet_values.rs`).
 */
@Service()
export class FacetValuesService implements FacetValueSource {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  values(field: FilterField, contains: string): Observable<FacetValues> {
    const narrowed = contains.trim();
    return this.ask({
      field_path: field.path,
      contains: narrowed === '' ? null : narrowed,
      limit: FACET_VALUES_LIMIT,
    }).pipe(map(({ values, complete }) => ({ values, complete })));
  }

  bounds(field: FilterField): Observable<NumberBounds | null> {
    return this.ask({ field_path: field.path }).pipe(map(({ bounds }) => bounds ?? null));
  }

  private ask(request: FacetValuesRequest): Observable<FacetValuesResponse> {
    return this.http.post<FacetValuesResponse>(
      `${this.config.apiBaseUrl}/api/search/facet-values`,
      request,
    );
  }
}
