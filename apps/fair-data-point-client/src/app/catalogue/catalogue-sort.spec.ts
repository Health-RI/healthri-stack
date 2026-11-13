import {
  CATALOGUE_SORT_OPTIONS,
  DEFAULT_CATALOGUE_SORT,
  catalogueSortFromKey,
} from './catalogue-sort';

describe('catalogueSortFromKey', () => {
  it('finds each ordering by the key the URL carries', () => {
    for (const option of CATALOGUE_SORT_OPTIONS) {
      expect(catalogueSortFromKey(option.key)).toBe(option);
    }
  });

  it('falls back to the default for a missing or unknown key', () => {
    expect(catalogueSortFromKey(null)).toBe(DEFAULT_CATALOGUE_SORT);
    expect(catalogueSortFromKey('sideways')).toBe(DEFAULT_CATALOGUE_SORT);
  });

  it('has a distinct key for every ordering, and the most recent update first', () => {
    const keys = CATALOGUE_SORT_OPTIONS.map((option) => option.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(DEFAULT_CATALOGUE_SORT).toMatchObject({ sort: 'updated', direction: 'desc' });
  });
});
