import { createEmptyFilterRow } from './filter-row';

describe('createEmptyFilterRow', () => {
  it('creates a row with no field/operator selected and blank values', () => {
    const row = createEmptyFilterRow();

    expect(row.fieldPath).toBeNull();
    expect(row.operator).toBeNull();
    expect(row.value).toBe('');
    expect(row.valueTo).toBe('');
    expect(row.id).toHaveLength(36);
  });

  it('mints a distinct id per row', () => {
    expect(createEmptyFilterRow().id).not.toBe(createEmptyFilterRow().id);
  });
});
