import { FilterOperator } from '@health-ri/search-builder';
import { FilterRowsState } from './filter-rows-state';

describe('FilterRowsState', () => {
  it('starts with one empty row and nothing submitted', () => {
    const state = new FilterRowsState();

    expect(state.rows()).toHaveLength(1);
    expect(state.rows()[0].fieldPath).toBeNull();
    expect(state.submittedRows()).toEqual([]);
  });

  it('adds, updates and removes rows', () => {
    const state = new FilterRowsState();
    state.addRow();
    const [first, second] = state.rows();

    state.updateRow(second.id, { fieldPath: 'urn:p', operator: FilterOperator.Is, value: 'x' });
    expect(state.rows()[1]).toMatchObject({ fieldPath: 'urn:p', value: 'x' });
    expect(state.rows()[0]).toEqual(first);

    state.removeRow(first.id);
    expect(state.rows().map((row) => row.id)).toEqual([second.id]);
  });

  it('never ends up with no row to edit', () => {
    const state = new FilterRowsState();
    const [only] = state.rows();

    state.removeRow(only.id);

    expect(state.rows()).toHaveLength(1);
    expect(state.rows()[0].id).not.toBe(only.id);
  });

  it('only submits what search() was called with, until cleared', () => {
    const state = new FilterRowsState();
    const [row] = state.rows();
    state.updateRow(row.id, { fieldPath: 'urn:p', value: 'a' });
    expect(state.submittedRows()).toEqual([]);

    state.search();
    state.updateRow(row.id, { value: 'b' });
    expect(state.submittedRows()[0].value).toBe('a');

    state.clear();
    expect(state.submittedRows()).toEqual([]);
    expect(state.rows()[0].fieldPath).toBeNull();
  });
});
