import type { PickerOption } from './picker-option';

/** Options listed under one group heading; `label` is empty when they have no group. */
export interface OptionGroup<T> {
  readonly label: string;
  readonly items: readonly T[];
}

/**
 * The shape of an IRI: a scheme, a colon, then no whitespace. The same well-formedness check
 * fairdata-form's server applies; it decides only whether to offer the typed text as an IRI, the
 * consumer still validates what is stored.
 */
const IRI_SHAPE = /^[a-z][a-z0-9+.-]*:\S+$/i;

/** Whether `text` has the shape of an IRI (`https://...`, `urn:...`). */
export function looksLikeIri(text: string): boolean {
  return IRI_SHAPE.test(text.trim());
}

/**
 * `text` lowercased and without accents ("Curaçao" gives "curacao"), so a search finds a label
 * however the user, or the vocabulary, spells its accents. NFD splits each accented letter into
 * the letter and a combining mark, and the marks (`\p{M}`) are then dropped.
 */
export function foldForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The text an option is found by: its search text (or label) and its description, folded. */
function haystack(option: PickerOption): string {
  return foldForSearch(`${option.searchText ?? option.label} ${option.description ?? ''}`);
}

/**
 * The options whose labels, notation or description contain `text`, ignoring case and accents; every option
 * for blank text. The dropdown's in-browser filter (a substring test, like the original).
 */
export function filterOptions(
  options: readonly PickerOption[],
  text: string,
): readonly PickerOption[] {
  const needle = foldForSearch(text.trim());
  if (needle === '') {
    return options;
  }
  return options.filter((option) => haystack(option).includes(needle));
}

/**
 * `items` per group, in their order: a new group starts wherever the group changes, so the
 * consumer's order (binding order, cached sources first) is kept.
 */
export function groupBy<T>(
  items: readonly T[],
  groupOf: (item: T) => string | undefined,
): readonly OptionGroup<T>[] {
  const groups: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = groupOf(item) ?? '';
    const last = groups.at(-1);
    if (last?.label === label) {
      last.items.push(item);
    } else {
      groups.push({ label, items: [item] });
    }
  }
  return groups;
}
