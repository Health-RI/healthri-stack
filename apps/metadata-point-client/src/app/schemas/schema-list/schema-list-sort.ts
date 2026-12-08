import type { SchemaSort } from '../schema.model';

/** One way the schema list can be ordered, as a reader names it and as the server is asked for it. */
export interface SchemaSortOption {
  /** What the URL carries for this ordering. */
  readonly key: string;
  readonly label: string;
  readonly sort: SchemaSort;
  readonly direction: 'asc' | 'desc';
}

/** The orderings on offer, in the order the sort control lists them; the first is the default. */
export const SCHEMA_SORT_OPTIONS: readonly SchemaSortOption[] = [
  { key: 'label-asc', label: 'Name A to Z', sort: 'label', direction: 'asc' },
  { key: 'label-desc', label: 'Name Z to A', sort: 'label', direction: 'desc' },
  { key: 'created-desc', label: 'Newest first', sort: 'created', direction: 'desc' },
  { key: 'created-asc', label: 'Oldest first', sort: 'created', direction: 'asc' },
  { key: 'resources-desc', label: 'Most resources', sort: 'resources', direction: 'desc' },
  { key: 'resources-asc', label: 'Fewest resources', sort: 'resources', direction: 'asc' },
];

export const DEFAULT_SCHEMA_SORT: SchemaSortOption = SCHEMA_SORT_OPTIONS[0];

/** The ordering a URL asks for; an unknown or missing one is the default, never an error. */
export function schemaSortFromKey(key: string | null): SchemaSortOption {
  return SCHEMA_SORT_OPTIONS.find((option) => option.key === key) ?? DEFAULT_SCHEMA_SORT;
}
