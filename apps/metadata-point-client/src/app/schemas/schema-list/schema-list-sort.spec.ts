import { DEFAULT_SCHEMA_SORT, SCHEMA_SORT_OPTIONS, schemaSortFromKey } from './schema-list-sort';

describe('schema list ordering', () => {
  it('has a distinct key for every ordering', () => {
    const keys = SCHEMA_SORT_OPTIONS.map((option) => option.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('finds an ordering by its key', () => {
    expect(schemaSortFromKey('resources-desc')).toMatchObject({
      sort: 'resources',
      direction: 'desc',
    });
  });

  it('takes a missing or unknown key for the default, not an error', () => {
    expect(schemaSortFromKey(null)).toBe(DEFAULT_SCHEMA_SORT);
    expect(schemaSortFromKey('nonsense')).toBe(DEFAULT_SCHEMA_SORT);
  });
});
