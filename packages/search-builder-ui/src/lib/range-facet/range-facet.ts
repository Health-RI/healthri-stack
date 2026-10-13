import { Component, computed, input, linkedSignal, output } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { type FilterField, deriveFacetWidget, fieldLabel } from '@health-ri/search-builder';
import { TextField } from '@health-ri/ui';
import type { FacetValueSource } from '../facet-value-source';

/** A range's two ends, as text; an empty end is open. */
export interface RangeEnds {
  from: string;
  to: string;
}

type End = keyof RangeEnds;

/** How many steps a slider over a range with a fractional bound has. */
const FRACTIONAL_STEPS = 100;

/**
 * One field filtered by a range: a date field by a from/to date pair; a number field by two number
 * inputs and, once `source` says what the field's smallest and largest values are, a two-thumb
 * slider between them. A slider moved to its end leaves that end open, so the full range is no
 * filter at all. Nothing is emitted while a thumb is dragged or a number typed, only when the
 * change is made (the thumb let go, the input left or Enter pressed), so a search doesn't run for
 * every step on the way. Leaving an input commits too, since a browser doesn't always report a
 * change to a date input as one; an unchanged range is never emitted, so that costs nothing.
 *
 * Presentational: it emits the new ends, and the owner keeps the search.
 */
@Component({
  selector: 'sb-range-facet',
  imports: [TextField],
  templateUrl: './range-facet.html',
  styleUrl: './range-facet.scss',
})
export class RangeFacet {
  readonly field = input.required<FilterField>();
  readonly range = input.required<RangeEnds>();
  readonly source = input.required<FacetValueSource>();

  readonly changed = output<RangeEnds>();

  protected readonly id = `sb-range-facet-${crypto.randomUUID()}`;
  protected readonly label = computed(() => fieldLabel(this.field()));
  protected readonly isDate = computed(
    () => deriveFacetWidget(this.field().representativeShape) === 'date',
  );
  /**
   * The owner's range by value: an owner may well hand over an equal range as a new object on
   * every change detection, which must not count as a change and wipe out an edit in progress.
   */
  private readonly ends = computed(() => this.range(), {
    equal: (a, b) => a.from === b.from && a.to === b.to,
  });
  /** What the inputs show while being edited, reset whenever the owner's range changes. */
  protected readonly draft = linkedSignal<RangeEnds>(() => this.ends());
  /**
   * The range last emitted, until the owner's range catches up: the owner applies a change
   * asynchronously (through a navigation), and a `change` and a `blur` for the same edit must
   * not both emit it.
   */
  private readonly committed = linkedSignal<RangeEnds>(() => this.ends());

  protected readonly bounds = rxResource({
    params: () => (this.isDate() ? undefined : { field: this.field() }),
    stream: ({ params }) => this.source().bounds(params.field),
  });

  /** The bounds a slider can span: known, and not a single value. */
  protected readonly sliderBounds = computed(() => {
    const bounds = this.bounds.hasValue() ? this.bounds.value() : null;
    return bounds === null || bounds.min >= bounds.max ? null : bounds;
  });

  protected readonly step = computed(() => {
    const bounds = this.sliderBounds();
    if (bounds === null || (Number.isInteger(bounds.min) && Number.isInteger(bounds.max))) {
      return 1;
    }
    return (bounds.max - bounds.min) / FRACTIONAL_STEPS;
  });

  /** Where each thumb sits: the draft's end, or the slider's own end when that end is open. */
  protected readonly thumbs = computed(() => {
    const bounds = this.sliderBounds();
    if (bounds === null) {
      return null;
    }
    const at = (text: string, fallback: number): number => {
      const value = Number(text);
      return text.trim() === '' || Number.isNaN(value)
        ? fallback
        : Math.min(Math.max(value, bounds.min), bounds.max);
    };
    const from = at(this.draft().from, bounds.min);
    const to = at(this.draft().to, bounds.max);
    const percent = (value: number): number =>
      ((value - bounds.min) / (bounds.max - bounds.min)) * 100;
    return { from, to, fromPercent: percent(from), toPercent: percent(to) };
  });

  protected readonly isSet = computed(() => this.range().from !== '' || this.range().to !== '');

  protected onInput(end: End, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => ({ ...draft, [end]: value }));
  }

  /** A thumb moved: it can't pass the other one, and at the slider's end it leaves its end open. */
  protected onSlide(end: End, event: Event): void {
    const bounds = this.sliderBounds();
    const thumbs = this.thumbs();
    if (bounds === null || thumbs === null) {
      return;
    }
    const value = Number((event.target as HTMLInputElement).value);
    const kept = end === 'from' ? Math.min(value, thumbs.to) : Math.max(value, thumbs.from);
    const open = end === 'from' ? kept <= bounds.min : kept >= bounds.max;
    (event.target as HTMLInputElement).value = String(kept);
    this.draft.update((draft) => ({ ...draft, [end]: open ? '' : String(kept) }));
  }

  protected commit(): void {
    const draft = { from: this.draft().from.trim(), to: this.draft().to.trim() };
    const committed = this.committed();
    if (draft.from !== committed.from || draft.to !== committed.to) {
      this.committed.set(draft);
      this.changed.emit(draft);
    }
  }

  protected clear(): void {
    this.draft.set({ from: '', to: '' });
    this.commit();
  }
}
