import { Component, computed, input, output } from '@angular/core';

/** The button shows from this many flagged values: one goes with its own remove button. */
export const REMOVE_ALL_MIN = 2;

/** The words of the button; the app's to word, plural included. */
export interface RemoveInvalidLabels {
  /** For a count of `REMOVE_ALL_MIN` or more, e.g. `(count) => \`Remove ${count} invalid items\``. */
  readonly remove: (count: number) => string;
}

/**
 * "Remove 3 invalid items": the one button that drops every value of a field the validator flagged
 * (store-then-flag: an invalid value is kept and flagged, never rejected), ported from
 * fairdata-form's `_remove_invalid.html`. Shown only when more than one value is flagged: one bad
 * value goes with its own remove button, many (a paste that split into fragments) in one click.
 * The list controls (`TagInput`, `TextBlockList`, `UrlList`) render it themselves; it is exported
 * for any other control holding flagged values (a vocabulary picker's unresolvable keys).
 *
 * Purely presentational: it emits `remove`, and the consumer drops the flagged values.
 */
@Component({
  selector: 'ui-remove-invalid',
  templateUrl: './remove-invalid.html',
  styleUrl: './remove-invalid.scss',
})
export class RemoveInvalid {
  /** How many values are flagged. */
  readonly count = input.required<number>();
  readonly labels = input.required<RemoveInvalidLabels>();
  readonly disabled = input(false);

  readonly remove = output();

  protected readonly visible = computed(() => this.count() >= REMOVE_ALL_MIN && !this.disabled());
}
