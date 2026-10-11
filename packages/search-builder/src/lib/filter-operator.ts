import type { WidgetKind } from '@health-ri/shacl-form';

/** The comparisons a filter row can apply to a field's value. */
export enum FilterOperator {
  Contains = 'contains',
  Equals = 'equals',
  Before = 'before',
  After = 'after',
  Between = 'between',
  Is = 'is',
}

export const OPERATOR_LABELS: Readonly<Record<FilterOperator, string>> = {
  [FilterOperator.Contains]: 'contains',
  [FilterOperator.Equals]: 'equals',
  [FilterOperator.Before]: 'before',
  [FilterOperator.After]: 'after',
  [FilterOperator.Between]: 'between',
  [FilterOperator.Is]: 'is',
};

/**
 * Which operators make sense for a field rendered with a given widget kind — e.g. a `date`
 * widget offers range comparisons, a `boolean` widget only offers an exact match. Keyed on
 * `WidgetKind` (from `@health-ri/shacl-form`'s `deriveWidget`) rather than the raw SHACL
 * constraints directly, so the operator list always matches whatever input the user actually
 * sees.
 */
export const OPERATORS_BY_WIDGET: Readonly<Record<WidgetKind, readonly FilterOperator[]>> = {
  text: [FilterOperator.Contains, FilterOperator.Equals],
  textarea: [FilterOperator.Contains, FilterOperator.Equals],
  uri: [FilterOperator.Equals],
  select: [FilterOperator.Equals],
  boolean: [FilterOperator.Is],
  date: [
    FilterOperator.Before,
    FilterOperator.After,
    FilterOperator.Equals,
    FilterOperator.Between,
  ],
};
