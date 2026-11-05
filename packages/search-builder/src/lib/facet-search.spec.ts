import { FacetKind } from './facet-kind';
import {
  EMPTY_FACET_SEARCH,
  type FacetSearch,
  FacetQueryParam,
  clearField,
  facetSearchFromQueryParams,
  facetSearchToQueryParams,
  isFacetSearchEmpty,
  selectedRange,
  selectedValues,
  setRange,
  toggleValue,
  withText,
} from './facet-search';

const THEME = 'http://www.w3.org/ns/dcat#theme';
const ISSUED = 'http://purl.org/dc/terms/issued';

/** A reader over a query string, like Angular's `ParamMap`. */
function reader(query: string) {
  const params = new URLSearchParams(query);
  return { get: (name: string) => params.get(name), getAll: (name: string) => params.getAll(name) };
}

/** What `facetSearchToQueryParams` gives, as a query string. */
function toQuery(search: FacetSearch): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(facetSearchToQueryParams(search))) {
    for (const item of [value ?? []].flat()) {
      params.append(name, item);
    }
  }
  return params.toString();
}

describe('changing a faceted search', () => {
  it('toggles values on a field, in the order picked, and drops the field when none are left', () => {
    let search = toggleValue(EMPTY_FACET_SEARCH, THEME, 'urn:b');
    search = toggleValue(search, THEME, 'urn:a');
    expect(selectedValues(search, THEME)).toEqual(['urn:b', 'urn:a']);

    search = toggleValue(toggleValue(search, THEME, 'urn:b'), THEME, 'urn:a');
    expect(search.selections).toEqual([]);
  });

  it('sets a range, trimmed, and drops it when both ends are empty', () => {
    let search = setRange(EMPTY_FACET_SEARCH, ISSUED, ' 2024-01-01 ', '');
    expect(selectedRange(search, ISSUED)).toEqual({ from: '2024-01-01', to: '' });

    search = setRange(search, ISSUED, '', ' ');
    expect(search.selections).toEqual([]);
    expect(selectedRange(search, ISSUED)).toEqual({ from: '', to: '' });
  });

  it('keeps a field in its place when it changes, and clears one field alone', () => {
    let search = toggleValue(EMPTY_FACET_SEARCH, THEME, 'urn:a');
    search = setRange(search, ISSUED, '2024-01-01', '');
    search = toggleValue(search, THEME, 'urn:b');
    expect(search.selections.map((s) => s.fieldPath)).toEqual([THEME, ISSUED]);

    expect(clearField(search, THEME).selections.map((s) => s.fieldPath)).toEqual([ISSUED]);
  });

  it('is empty with only blank text and no selections', () => {
    expect(isFacetSearchEmpty(withText(EMPTY_FACET_SEARCH, '  '))).toBe(true);
    expect(isFacetSearchEmpty(withText(EMPTY_FACET_SEARCH, 'cohort'))).toBe(false);
    expect(isFacetSearchEmpty(toggleValue(EMPTY_FACET_SEARCH, THEME, 'urn:a'))).toBe(false);
  });
});

describe('a faceted search in the URL', () => {
  it('round-trips text, values (including a value with the separator in it) and ranges', () => {
    let search = withText(EMPTY_FACET_SEARCH, 'cohort');
    search = toggleValue(search, THEME, 'urn:a');
    search = toggleValue(search, THEME, 'a | b');
    search = setRange(search, ISSUED, '', '2024-12-31');

    const back = facetSearchFromQueryParams(reader(toQuery(search)));

    expect(back).toEqual(search);
  });

  it('leaves empty parts out of the URL', () => {
    expect(facetSearchToQueryParams(withText(EMPTY_FACET_SEARCH, '  '))).toEqual({
      [FacetQueryParam.text]: undefined,
      [FacetQueryParam.value]: undefined,
      [FacetQueryParam.range]: undefined,
    });
  });

  it('skips malformed parameters and repeated values, since anyone can edit a URL', () => {
    const search = facetSearchFromQueryParams(
      reader('v=nofield&v=%7Cvalue&v=urn:f%7C&v=urn:f%7Cx&v=urn:f%7Cx&r=urn:d%7C1&r=%7C1%7C2'),
    );

    expect(search.selections).toEqual([
      { kind: FacetKind.Values, fieldPath: 'urn:f', values: ['x'] },
    ]);
  });
});
