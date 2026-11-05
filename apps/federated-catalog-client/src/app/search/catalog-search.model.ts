import type { components } from '../core/api-types';

/** A structured search, its answer and the pieces of it. Generated - see `core/api-types.ts`. */
export type SearchFacet = components['schemas']['FacetFilter'];
export type SearchRequest = components['schemas']['SearchRequest'];
export type SearchResponse = components['schemas']['SearchResponse'];
export type SearchResult = components['schemas']['SearchResult'];
export type FacetValuesRequest = components['schemas']['FacetValuesRequest'];
export type FacetValuesResponse = components['schemas']['FacetValuesResponse'];
/** A FAIR Data Point a resource was found at. */
export type SearchOrigin = components['schemas']['Origin'];
export type SourceStatus = components['schemas']['SourceStatus'];

export const SourceStatusLabel: Record<SourceStatus, string> = {
  answered: 'Answered',
  timed_out: 'Timed out',
  failed: 'Failed',
  skipped_loop: 'Skipped (already asked)',
};
