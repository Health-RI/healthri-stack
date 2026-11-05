import { Component, computed, input } from '@angular/core';

/**
 * A label, optional hint, one control and an optional validation message, wired together: the
 * label's `for`, the control's `id`, and its `aria-describedby`/`aria-invalid`/`aria-required` all
 * come from here, so a page doesn't hand-build (and forget half of) that grouping around every
 * `uiTextField`. The control opts in with `uiFormFieldControl`, which reads those ids from the
 * nearest `<ui-form-field>`:
 *
 * ```html
 * <ui-form-field label="Title" [error]="titleError()" [required]="true">
 *   <input uiTextField uiFormFieldControl type="text" [value]="title()" />
 * </ui-form-field>
 * ```
 *
 * Purely presentational: it shows the `error` it's given and never decides when something is
 * invalid. A group of radios has its own `<legend>` and doesn't use this (see `RadioGroup`).
 */
@Component({
  selector: 'ui-form-field',
  templateUrl: './form-field.html',
  styleUrl: './form-field.scss',
})
export class FormField {
  readonly label = input.required<string>();
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly required = input(false);

  private readonly idPrefix = `ui-form-field-${crypto.randomUUID()}`;
  readonly controlId = `${this.idPrefix}-control`;
  protected readonly hintId = `${this.idPrefix}-hint`;
  protected readonly errorId = `${this.idPrefix}-error`;

  /** The ids of whichever of the hint and the error message are currently shown. */
  readonly describedBy = computed(() => {
    const ids = [this.hint() ? this.hintId : null, this.error() ? this.errorId : null].filter(
      (id) => id !== null,
    );
    return ids.length > 0 ? ids.join(' ') : null;
  });
}
