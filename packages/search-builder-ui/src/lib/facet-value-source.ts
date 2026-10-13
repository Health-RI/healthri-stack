import type { FacetValues, FilterField, NumberBounds } from '@health-ri/search-builder';
import type { Observable } from 'rxjs';

/**
 * Where a facet's options come from - one FAIR Data Point's triple store, or a federated catalog
 * across many - which only the app knows. The panel asks lazily: a values facet when it is first
 * opened (and again as the user types to narrow it), a number range when it is shown.
 */
export interface FacetValueSource {
  /** The values `field` has, narrowed to those containing `contains` (ignoring case). */
  values(field: FilterField, contains: string): Observable<FacetValues>;
  /** The smallest and largest number `field` has, or `null` when it has none. */
  bounds(field: FilterField): Observable<NumberBounds | null>;
}
