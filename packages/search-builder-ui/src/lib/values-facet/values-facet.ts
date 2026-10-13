import { Component, computed, input, output, signal } from '@angular/core';
import { rxResource, toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  type FacetValues,
  type FilterField,
  deriveFacetWidget,
  fieldLabel,
  shortIri,
} from '@health-ri/search-builder';
import { Checkbox, TextField } from '@health-ri/ui';
import { debounceTime } from 'rxjs';
import type { FacetValueSource } from '../facet-value-source';

/** How long typing pauses before the values are looked up again. */
const FILTER_DEBOUNCE_MS = 300;
/** A list of allowed values longer than this gets a box to find one in. */
const FILTER_BOX_THRESHOLD = 8;
/** How a boolean's two values read. */
const BOOLEAN_LABELS: ReadonlyMap<string, string> = new Map([
  ['true', 'Yes'],
  ['false', 'No'],
]);
const BOOLEAN_VALUES = ['true', 'false'] as const;

/**
 * One field filtered by picking values: a row that opens to a checkbox list of the values that
 * exist, with the picked ones shown as removable chips whether it is open or not. A list the
 * schema fixes (`sh:in`, or a boolean's yes/no) is offered as is; any other is asked of `source`
 * only once the row is first opened, and again as the user types to narrow it, so a panel of many
 * facets costs nothing until one is used.
 *
 * Presentational: it emits the value toggled, and the owner keeps the search.
 */
@Component({
  selector: 'sb-values-facet',
  imports: [Checkbox, TextField],
  templateUrl: './values-facet.html',
  styleUrl: './values-facet.scss',
})
export class ValuesFacet {
  readonly field = input.required<FilterField>();
  readonly selected = input.required<readonly string[]>();
  readonly source = input.required<FacetValueSource>();

  readonly toggled = output<string>();

  protected readonly id = `sb-values-facet-${crypto.randomUUID()}`;
  protected readonly label = computed(() => fieldLabel(this.field()));
  protected readonly expanded = signal(false);
  protected readonly filterText = signal('');
  private readonly debouncedFilter = toSignal(
    toObservable(this.filterText).pipe(debounceTime(FILTER_DEBOUNCE_MS)),
    { initialValue: '' },
  );

  /** The values the schema itself fixes, or `null` when they have to be looked up. */
  private readonly fixedValues = computed<readonly string[] | null>(() => {
    const shape = this.field().representativeShape;
    if (shape.in !== null) {
      return shape.in;
    }
    return deriveFacetWidget(shape) === 'boolean' ? BOOLEAN_VALUES : null;
  });

  protected readonly fetched = rxResource({
    params: () =>
      this.expanded() && this.fixedValues() === null
        ? { field: this.field(), contains: this.debouncedFilter() }
        : undefined,
    stream: ({ params }) => this.source().values(params.field, params.contains),
  });

  private readonly offered = computed<FacetValues>(() => {
    const fixed = this.fixedValues();
    if (fixed !== null) {
      const text = this.filterText().trim().toLowerCase();
      return {
        values: fixed.filter((value) => this.display(value).toLowerCase().includes(text)),
        complete: true,
      };
    }
    return this.fetched.hasValue() ? this.fetched.value() : { values: [], complete: true };
  });

  protected readonly isBoolean = computed(() => this.fixedValues() === BOOLEAN_VALUES);

  /** What the list shows: the picked values first when the current list lacks them, then the rest. */
  protected readonly options = computed(() => {
    const offered = this.offered().values;
    return [...this.selected().filter((value) => !offered.includes(value)), ...offered];
  });
  protected readonly complete = computed(() => this.offered().complete);
  protected readonly showFilterBox = computed(() => {
    const fixed = this.fixedValues();
    return fixed === null || fixed.length > FILTER_BOX_THRESHOLD;
  });

  /**
   * How a value reads: a boolean as yes/no, an IRI by its last segment (the full IRI is shown
   * beside it in the list, and as the chip's tooltip), anything else as it is.
   */
  protected display(value: string): string {
    return this.isBoolean() ? (BOOLEAN_LABELS.get(value) ?? value) : shortIri(value);
  }

  protected toggleOpen(): void {
    this.expanded.update((expanded) => !expanded);
  }

  protected onFilterInput(event: Event): void {
    this.filterText.set((event.target as HTMLInputElement).value);
  }
}
