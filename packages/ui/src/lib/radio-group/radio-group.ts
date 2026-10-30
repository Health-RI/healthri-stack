import { Component, computed, input, output } from '@angular/core';

export interface RadioOption {
  readonly value: string;
  readonly label: string;
}

/**
 * A question with a few mutually exclusive answers: a native `<fieldset>`/`<legend>` around native
 * radios, so arrow-key movement, the single tab stop and screen-reader grouping are the
 * browser's own. Purely presentational: it renders the `options` and `value` it's given and emits
 * `valueChange` when an answer is picked; deciding what is valid, or what the answers mean, is the
 * consumer's job.
 */
@Component({
  selector: 'ui-radio-group',
  templateUrl: './radio-group.html',
})
export class RadioGroup {
  readonly legend = input.required<string>();
  readonly options = input.required<readonly RadioOption[]>();
  /** The selected option's `value`, or `null` while nothing is chosen. */
  readonly value = input<string | null>(null);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly required = input(false);
  readonly disabled = input(false);

  readonly valueChange = output<string>();

  private readonly idPrefix = `ui-radio-group-${crypto.randomUUID()}`;
  protected readonly name = this.idPrefix;
  protected readonly hintId = `${this.idPrefix}-hint`;
  protected readonly errorId = `${this.idPrefix}-error`;

  protected readonly describedBy = computed(() => {
    const ids = [this.hint() ? this.hintId : null, this.error() ? this.errorId : null].filter(
      (id) => id !== null,
    );
    return ids.length > 0 ? ids.join(' ') : null;
  });

  protected select(value: string): void {
    this.valueChange.emit(value);
  }
}
