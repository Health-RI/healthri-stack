import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, forwardRef, input } from '@angular/core';
import { FormField } from '../form-field/form-field';
import {
  RequirementBadge,
  type RequirementBadgeLabels,
} from '../requirement-badge/requirement-badge';

/** The words of the field's requirement marker (see `RequirementBadge`). */
export type FieldShellLabels = RequirementBadgeLabels;

/**
 * One field of a metadata form as fairdata-form shows it (`uxmapper/field.html` and
 * `field_feedback.html`): the bold label with its required star or "Recommended" pill, a slot
 * beside the label for the field's save status, the description above the control, the control,
 * the help text under it in italics and the inline error, all in a softly tinted block that gets a
 * red ring while the field is invalid.
 *
 * It is a `FormField` with more parts, not a rewrite of one: it extends `FormField` and stands in
 * for it (`providers`), so `uiFormFieldControl` wires the control's `id`, `aria-describedby`,
 * `aria-invalid` and `aria-required` here exactly as it does inside `<ui-form-field>`. `hint` is the
 * description above the control; `help` is the text under it. Put the save status in the slot:
 *
 * ```html
 * <ui-field-shell label="Title" [required]="true" [labels]="labels" [error]="error()">
 *   <ui-field-save-status uiFieldShellAside [state]="saveState()" [labels]="saveLabels" />
 *   <ui-control-state [validity]="validity()" [saving]="saving()">
 *     <input uiTextField uiFormFieldControl type="text" />
 *   </ui-control-state>
 * </ui-field-shell>
 * ```
 *
 * The slot sits beside the label, not in it, so the status never joins the control's name.
 *
 * A field whose control is several controls (`DurationInput`, `DateTimeInput`) needs nothing else:
 * those read `controlId`, `labelId` and `describedBy()` from the shell themselves and name their
 * group by the label. A field with no single control to point at (`CatalogDatasets`) sets `group`,
 * which renders the label as plain text with an id rather than a `<label for>` pointing nowhere.
 *
 * Purely presentational, like `FormField`: it shows the error and the requirement it's given.
 */
@Component({
  selector: 'ui-field-shell',
  imports: [NgTemplateOutlet, RequirementBadge],
  templateUrl: './field-shell.html',
  styleUrl: './field-shell.scss',
  providers: [{ provide: FormField, useExisting: forwardRef(() => FieldShell) }],
  host: {
    '[class.field-shell--framed]': 'framed()',
    '[class.field-shell--invalid]': 'error() !== null && error() !== ""',
  },
})
export class FieldShell extends FormField {
  /** The schema recommends this field: a "Recommended" pill after the label. */
  readonly recommended = input(false);
  /** Help under the control, in italics (the description above it is `hint`). */
  readonly help = input<string | null>(null);
  /** The control is a group of controls with no one element to point a `<label for>` at. */
  readonly group = input(false);
  /** Draw the field as its own tinted block, as the form workspace does. */
  readonly framed = input(true);
  readonly labels = input.required<FieldShellLabels>();

  /** The label's id, for a group that names itself by it (`aria-labelledby`). */
  readonly labelId = `${this.controlId}-label`;
  protected readonly helpId = `${this.controlId}-help`;

  /** The ids of whichever of the description, the help and the error are currently shown. */
  override readonly describedBy = computed(() => {
    const ids = [
      this.hint() ? this.hintId : null,
      this.help() ? this.helpId : null,
      this.error() ? this.errorId : null,
    ].filter((id) => id !== null);
    return ids.length > 0 ? ids.join(' ') : null;
  });
}
