import { signal } from '@angular/core';
import { type FilterRow, createEmptyFilterRow } from '@health-ri/search-builder';

/**
 * The editable list of filter rows and the snapshot last submitted. Only what `search()` last
 * submitted should narrow a result, so typing into a filter's value doesn't run a query per
 * keystroke. A plain class, not an injectable: each search builder owns its own instance.
 */
export class FilterRowsState {
  readonly rows = signal<FilterRow[]>([createEmptyFilterRow()]);

  private readonly submitted = signal<FilterRow[]>([]);
  readonly submittedRows = this.submitted.asReadonly();

  addRow(): void {
    this.rows.update((rows) => [...rows, createEmptyFilterRow()]);
  }

  /** Removes a row; the last one is replaced by an empty row so there is always one to edit. */
  removeRow(id: string): void {
    this.rows.update((rows) => {
      const next = rows.filter((row) => row.id !== id);
      return next.length > 0 ? next : [createEmptyFilterRow()];
    });
  }

  updateRow(id: string, patch: Partial<FilterRow>): void {
    this.rows.update((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  /** Makes the current rows the ones a result should be narrowed by. */
  search(): void {
    this.submitted.set(this.rows());
  }

  /** Resets both the editable rows and whatever was last submitted. */
  clear(): void {
    this.rows.set([createEmptyFilterRow()]);
    this.submitted.set([]);
  }
}
