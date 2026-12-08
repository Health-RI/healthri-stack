import type { ResourceSortDirection, ResourceSortField } from '../resources/resource.model';

/** One way the catalogue can be ordered, as a reader names it and as the server is asked for it. */
export interface CatalogueSortOption {
  /** What the URL carries for this ordering. */
  readonly key: string;
  readonly label: string;
  readonly sort: ResourceSortField;
  readonly direction: ResourceSortDirection;
}

/** The orderings on offer, in the order the sort control lists them; the first is the default. */
export const CATALOGUE_SORT_OPTIONS: readonly CatalogueSortOption[] = [
  { key: 'updated-desc', label: 'Recently updated', sort: 'updated', direction: 'desc' },
  { key: 'updated-asc', label: 'Least recently updated', sort: 'updated', direction: 'asc' },
  { key: 'created-desc', label: 'Newest first', sort: 'created', direction: 'desc' },
  { key: 'created-asc', label: 'Oldest first', sort: 'created', direction: 'asc' },
  { key: 'title-asc', label: 'Title A to Z', sort: 'title', direction: 'asc' },
  { key: 'title-desc', label: 'Title Z to A', sort: 'title', direction: 'desc' },
];

export const DEFAULT_CATALOGUE_SORT: CatalogueSortOption = CATALOGUE_SORT_OPTIONS[0];

/** The ordering a URL asks for; an unknown or missing one is the default, never an error. */
export function catalogueSortFromKey(key: string | null): CatalogueSortOption {
  return CATALOGUE_SORT_OPTIONS.find((option) => option.key === key) ?? DEFAULT_CATALOGUE_SORT;
}
