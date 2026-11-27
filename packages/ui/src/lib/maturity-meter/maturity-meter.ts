import { Component, computed, input, model } from '@angular/core';

/** How much a field matters to a record's maturity, as fairdata-form's maturity meters count it. */
export type MaturityCategory = 'mandatory' | 'recommended' | 'optional';

/** The categories in the order they are always shown. */
export const MATURITY_CATEGORIES: readonly MaturityCategory[] = [
  'mandatory',
  'recommended',
  'optional',
];

/** One category's fields on the form: how many there are, and how many are still open. */
export interface MaturityCategoryCount {
  readonly category: MaturityCategory;
  readonly total: number;
  readonly open: number;
}

/**
 * `full` is the sidebar's: the percentage over a stacked bar, then one toggle per row. `compact`
 * is a single row: the percentage, then per category a dot and its count. `auto` is compact on a
 * narrow screen and full from the theme's wide breakpoint up.
 */
export type MaturityMeterLayout = 'auto' | 'full' | 'compact';

/** The words of the meter; the app's to word. */
export interface MaturityMeterLabels {
  /** The heading over the percentage, e.g. "Maturity". */
  readonly heading: string;
  /** The accessible name of the group of toggles, e.g. "Show open fields". */
  readonly toggles: string;
  /** Said after a toggle's count for a screen reader, e.g. "open" gives "Mandatory 3 open". */
  readonly open: string;
  /** Each category's name, e.g. "Mandatory". */
  readonly categories: Readonly<Record<MaturityCategory, string>>;
}

interface Segment {
  readonly category: MaturityCategory;
  /** The category's filled fields as a share of every field on the form, 0 to 100. */
  readonly share: number;
}

/**
 * How mature a form is, and which categories' open fields to point out; ported from fairdata-form's
 * maturity toggles, which lead its section index. Purely presentational: the consumer counts the
 * fields (`categories`), and the component derives the rest and reports which categories the user
 * asks to see (`shown`, two-way).
 *
 * - The percentage of all fields that are filled, rounded down.
 * - A stacked bar with one segment per category, as wide as that category's filled fields' share
 *   of every field; it grows open on first paint (CSS only, none with reduced motion).
 * - One toggle per category (`aria-pressed`) with its open count. What showing a category means
 *   (outlining its open fields, the chips in `SectionIndex`) is the consumer's.
 *
 * A category with no fields at all is left out, as fairdata-form leaves out "recommended" when no
 * field is recommended.
 */
@Component({
  selector: 'ui-maturity-meter',
  templateUrl: './maturity-meter.html',
  styleUrl: './maturity-meter.scss',
})
export class MaturityMeter {
  readonly categories = input.required<readonly MaturityCategoryCount[]>();
  readonly labels = input.required<MaturityMeterLabels>();
  readonly layout = input<MaturityMeterLayout>('auto');
  /** The categories whose open fields the user wants pointed out. */
  readonly shown = model<readonly MaturityCategory[]>([]);

  protected readonly present = computed(() =>
    MATURITY_CATEGORIES.flatMap((category) =>
      this.categories().filter((count) => count.category === category && count.total > 0),
    ),
  );

  private readonly total = computed(() =>
    this.present().reduce((sum, count) => sum + count.total, 0),
  );

  protected readonly percent = computed(() => {
    const total = this.total();
    const open = this.present().reduce((sum, count) => sum + Math.min(count.open, count.total), 0);
    return total > 0 ? Math.floor((100 * (total - open)) / total) : 0;
  });

  protected readonly segments = computed((): Segment[] => {
    const total = this.total();
    return this.present().map((count) => ({
      category: count.category,
      share: total > 0 ? (100 * Math.max(count.total - count.open, 0)) / total : 0,
    }));
  });

  protected isShown(category: MaturityCategory): boolean {
    return this.shown().includes(category);
  }

  protected floor(value: number): number {
    return Math.floor(value);
  }

  protected toggle(category: MaturityCategory): void {
    const next = new Set(this.shown());
    if (next.has(category)) {
      next.delete(category);
    } else {
      next.add(category);
    }
    this.shown.set(MATURITY_CATEGORIES.filter((each) => next.has(each)));
  }
}
