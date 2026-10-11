import { FilterOperator } from './filter-operator';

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

/**
 * Whether a row says enough to filter on: a field, an operator and a value (and a second value for
 * `between`). A row that isn't complete yet is left out of a search rather than being an error, so
 * a half-filled row doesn't block it.
 */
export function isFilterRowComplete(row: FilterRow): boolean {
  if (row.fieldPath === null || row.operator === null || row.value.trim() === '') {
    return false;
  }
  return row.operator !== FilterOperator.Between || row.valueTo.trim() !== '';
}
