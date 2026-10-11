import { Component, type ElementRef, input, output, viewChild } from '@angular/core';
import type { FilterField, FilterRow } from '@health-ri/search-builder';
import { Button } from '@health-ri/ui';
import { FilterRowEditor } from '../filter-row-editor/filter-row-editor';
import type { ValueSuggester } from '../value-suggester';

/** A change to the row with this id. */
export interface RowPatch {
  id: string;
  patch: Partial<FilterRow>;
}

/**
 * The filter rows with their "+ Add filter", "Search" and "Clear" actions. Presentational: the
 * owner keeps the rows (see `FilterRowsState`) and decides what a search does.
 */
@Component({
  selector: 'sb-filter-rows-editor',
  imports: [FilterRowEditor, Button],
  templateUrl: './filter-rows-editor.html',
  styleUrl: './filter-rows-editor.scss',
})
export class FilterRowsEditor {
  readonly rows = input.required<readonly FilterRow[]>();
  readonly fields = input.required<readonly FilterField[]>();
  readonly suggest = input.required<ValueSuggester>();

  readonly rowChanged = output<RowPatch>();
  readonly rowRemoved = output<string>();
  readonly rowAdded = output();
  readonly searched = output();
  readonly cleared = output();

  // Native constraint validation (e.g. a "uri" field's `type="url"`) only ever runs via a form's
  // `reportValidity()`.
  private readonly form = viewChild<ElementRef<HTMLFormElement>>('rowsForm');

  protected search(): void {
    if (this.form()?.nativeElement.reportValidity() === false) {
      return;
    }
    this.searched.emit();
  }
}
