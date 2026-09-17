import type { FilterOperator } from './filter-operator';

/**
 * One filter-row's state. `valueTo` is only meaningful for `FilterOperator.Between` — kept as a
 * plain field rather than a discriminated union so a row's shape doesn't change as the user picks
 * an operator (simpler two-way binding for the value inputs).
 */
export interface FilterRow {
  id: string;
  fieldPath: string | null;
  operator: FilterOperator | null;
  value: string;
  valueTo: string;
}

export function createEmptyFilterRow(): FilterRow {
  return { id: crypto.randomUUID(), fieldPath: null, operator: null, value: '', valueTo: '' };
}
