import { FacetKind } from './facet-kind';

/** The values picked on one field; a resource matches with any one of them. */
export interface ValuesSelection {
  kind: FacetKind.Values;
  fieldPath: string;
  values: readonly string[];
}

/** A range on one field, both ends included; an empty end is open. */
export interface RangeSelection {
  kind: FacetKind.Range;
  fieldPath: string;
  from: string;
  to: string;
}

export type FacetSelection = ValuesSelection | RangeSelection;

/**
 * A faceted search: text some value must contain, and the selections every resource must match.
 * Immutable; every change below returns a new one, so it can sit in a signal or in the URL.
 */
export interface FacetSearch {
  text: string;
  selections: readonly FacetSelection[];
}

export const EMPTY_FACET_SEARCH: FacetSearch = { text: '', selections: [] };

export function isFacetSearchEmpty(search: FacetSearch): boolean {
  return search.text.trim() === '' && search.selections.length === 0;
}

export function withText(search: FacetSearch, text: string): FacetSearch {
  return { ...search, text };
}

export function selectedValues(search: FacetSearch, fieldPath: string): readonly string[] {
  const selection = search.selections.find((s) => s.fieldPath === fieldPath);
  return selection?.kind === FacetKind.Values ? selection.values : [];
}

export function selectedRange(
  search: FacetSearch,
  fieldPath: string,
): { from: string; to: string } {
  const selection = search.selections.find((s) => s.fieldPath === fieldPath);
  return selection?.kind === FacetKind.Range
    ? { from: selection.from, to: selection.to }
    : { from: '', to: '' };
}

/** Replaces the selection on `fieldPath` (keeping its place), or drops it when `next` is null. */
function replaceSelection(
  search: FacetSearch,
  fieldPath: string,
  next: FacetSelection | null,
): FacetSearch {
  const index = search.selections.findIndex((s) => s.fieldPath === fieldPath);
  const selections = [...search.selections];
  if (index === -1) {
    if (next !== null) {
      selections.push(next);
    }
  } else if (next === null) {
    selections.splice(index, 1);
  } else {
    selections.splice(index, 1, next);
  }
  return { ...search, selections };
}

/** Picks `value` on `fieldPath` if it isn't picked yet, and unpicks it if it is. */
export function toggleValue(search: FacetSearch, fieldPath: string, value: string): FacetSearch {
  const current = selectedValues(search, fieldPath);
  const values = current.includes(value)
    ? current.filter((picked) => picked !== value)
    : [...current, value];
  return replaceSelection(
    search,
    fieldPath,
    values.length === 0 ? null : { kind: FacetKind.Values, fieldPath, values },
  );
}

export function setRange(
  search: FacetSearch,
  fieldPath: string,
  from: string,
  to: string,
): FacetSearch {
  const [lower, upper] = [from.trim(), to.trim()];
  return replaceSelection(
    search,
    fieldPath,
    lower === '' && upper === ''
      ? null
      : { kind: FacetKind.Range, fieldPath, from: lower, to: upper },
  );
}

export function clearField(search: FacetSearch, fieldPath: string): FacetSearch {
  return replaceSelection(search, fieldPath, null);
}

/**
 * The URL query parameters a faceted search is kept in, so a search can be shared as a link and
 * survives a reload: `q` is the text, each `v` one picked value (`<field>|<value>`) and each `r`
 * one range (`<field>|<from>|<to>`).
 */
export const FacetQueryParam = {
  text: 'q',
  value: 'v',
  range: 'r',
} as const;

/**
 * Separates a field from its value in a parameter. A field is an IRI, which can't contain `|`, so
 * splitting at the first one is unambiguous even when a value contains it.
 */
const SEPARATOR = '|';

export type FacetQueryParams = Partial<Record<string, string | string[]>>;

export function facetSearchToQueryParams(search: FacetSearch): FacetQueryParams {
  const values: string[] = [];
  const ranges: string[] = [];
  for (const selection of search.selections) {
    if (selection.kind === FacetKind.Values) {
      values.push(...selection.values.map((value) => `${selection.fieldPath}${SEPARATOR}${value}`));
    } else {
      ranges.push([selection.fieldPath, selection.from, selection.to].join(SEPARATOR));
    }
  }
  const text = search.text.trim();
  return {
    [FacetQueryParam.text]: text === '' ? undefined : text,
    [FacetQueryParam.value]: values.length === 0 ? undefined : values,
    [FacetQueryParam.range]: ranges.length === 0 ? undefined : ranges,
  };
}

/** The parts of a URL's query a faceted search is read from (e.g. Angular's `ParamMap`). */
export interface QueryParamReader {
  get(name: string): string | null;
  getAll(name: string): string[];
}

/**
 * Reads a faceted search back from a URL. A URL is anyone's to edit, so a malformed parameter is
 * skipped rather than an error; what a search then sends is still checked by whatever runs it.
 */
export function facetSearchFromQueryParams(params: QueryParamReader): FacetSearch {
  let search: FacetSearch = { text: params.get(FacetQueryParam.text) ?? '', selections: [] };
  for (const param of params.getAll(FacetQueryParam.value)) {
    const at = param.indexOf(SEPARATOR);
    if (at > 0 && at < param.length - 1) {
      const [fieldPath, value] = [param.slice(0, at), param.slice(at + 1)];
      if (!selectedValues(search, fieldPath).includes(value)) {
        search = toggleValue(search, fieldPath, value);
      }
    }
  }
  for (const param of params.getAll(FacetQueryParam.range)) {
    const parts = param.split(SEPARATOR);
    if (parts.length === 3 && parts[0] !== '') {
      search = setRange(search, parts[0], parts[1], parts[2]);
    }
  }
  return search;
}
