import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import {
  FacetKind,
  type FacetSearch,
  type FilterField,
  deriveFacetWidget,
  facetKindOf,
  fieldLabel,
  selectedRange,
  selectedValues,
  setRange,
  splitFacetFields,
  toggleValue,
  withText,
} from '@health-ri/search-builder';
import { TextField } from '@health-ri/ui';
import type { FacetValueSource } from '../facet-value-source';
import { RangeFacet, type RangeEnds } from '../range-facet/range-facet';
import { ValuesFacet } from '../values-facet/values-facet';

/** "More filters" gets a box to find a filter by name once it holds more than this many. */
const FIND_FILTER_THRESHOLD = 10;

/**
 * The faceted search panel, after the national Health Data Catalogue's: free text, then one facet
 * per field (picked values for most, a range for dates and numbers), the most prominent ones
 * shown and the rest under "More filters" (see `splitFacetFields`). Every change emits the whole
 * new search at once, to be applied straight away; the text is applied when submitted.
 *
 * Presentational: the owner keeps `search` (both apps keep it in the URL) and runs it, and
 * supplies `source` for what each facet offers.
 */
@Component({
  selector: 'sb-facet-panel',
  imports: [NgTemplateOutlet, RangeFacet, TextField, ValuesFacet],
  templateUrl: './facet-panel.html',
  styleUrl: './facet-panel.scss',
})
export class FacetPanel {
  readonly fields = input.required<readonly FilterField[]>();
  readonly search = input.required<FacetSearch>();
  readonly source = input.required<FacetValueSource>();
  /** What to say when there is no field to filter on, in the app's own terms. */
  readonly noFieldsMessage = input(
    'There is no field to filter on yet; the text search still works.',
  );

  /**
   * Whether the panel shows its own text search. A page that puts the search elsewhere (a larger
   * box above the results) turns it off rather than offering two boxes for the same text.
   */
  readonly showSearch = input(true);

  readonly searchChange = output<FacetSearch>();

  protected readonly id = `sb-facet-panel-${crypto.randomUUID()}`;
  protected readonly FacetKind = FacetKind;
  protected readonly split = computed(() => splitFacetFields(this.fields()));
  protected readonly textDraft = linkedSignal(() => this.search().text);

  /** Open from the start when a field under it is filtered on, so no filter is out of sight. */
  protected readonly moreOpen = linkedSignal(() =>
    this.split().more.some((field) =>
      this.search().selections.some((selection) => selection.fieldPath === field.path),
    ),
  );
  protected readonly findText = signal('');
  protected readonly showFindBox = computed(() => this.split().more.length > FIND_FILTER_THRESHOLD);
  protected readonly moreShown = computed(() => {
    const text = this.findText().trim().toLowerCase();
    return this.split().more.filter((field) => fieldLabel(field).toLowerCase().includes(text));
  });

  protected kindOf(field: FilterField): FacetKind {
    return facetKindOf(deriveFacetWidget(field.representativeShape));
  }

  protected valuesOf(field: FilterField): readonly string[] {
    return selectedValues(this.search(), field.path);
  }

  protected rangeOf(field: FilterField): RangeEnds {
    return selectedRange(this.search(), field.path);
  }

  protected onTextInput(event: Event): void {
    this.textDraft.set((event.target as HTMLInputElement).value);
  }

  protected submitText(event: Event): void {
    event.preventDefault();
    if (this.textDraft() !== this.search().text) {
      this.searchChange.emit(withText(this.search(), this.textDraft()));
    }
  }

  protected toggle(field: FilterField, value: string): void {
    this.searchChange.emit(toggleValue(this.search(), field.path, value));
  }

  protected changeRange(field: FilterField, { from, to }: RangeEnds): void {
    this.searchChange.emit(setRange(this.search(), field.path, from, to));
  }

  protected toggleMore(): void {
    this.moreOpen.update((open) => !open);
  }

  protected onFindInput(event: Event): void {
    this.findText.set((event.target as HTMLInputElement).value);
  }
}
