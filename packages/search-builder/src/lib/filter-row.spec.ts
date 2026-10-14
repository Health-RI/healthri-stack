import { FilterOperator } from './filter-operator';
import { createEmptyFilterRow, isFilterRowComplete } from './filter-row';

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

describe('isFilterRowComplete', () => {
  const row = { ...createEmptyFilterRow(), fieldPath: 'urn:p', operator: FilterOperator.Equals };

  it('needs a field, an operator and a value', () => {
    expect(isFilterRowComplete(createEmptyFilterRow())).toBe(false);
    expect(isFilterRowComplete({ ...row, value: '' })).toBe(false);
    expect(isFilterRowComplete({ ...row, value: '   ' })).toBe(false);
    expect(isFilterRowComplete({ ...row, fieldPath: null, value: 'x' })).toBe(false);
    expect(isFilterRowComplete({ ...row, operator: null, value: 'x' })).toBe(false);
    expect(isFilterRowComplete({ ...row, value: 'x' })).toBe(true);
  });

  it('needs a second value for between', () => {
    const between = { ...row, operator: FilterOperator.Between, value: '1' };

    expect(isFilterRowComplete(between)).toBe(false);
    expect(isFilterRowComplete({ ...between, valueTo: '2' })).toBe(true);
  });
});
