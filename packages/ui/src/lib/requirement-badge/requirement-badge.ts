import { Component, input } from '@angular/core';

/** How much a schema asks for a field: it must be filled, or it should be. */
export type Requirement = 'required' | 'recommended';

/** The words of the marker; the app's to word. */
export interface RequirementBadgeLabels {
  /** The tooltip of the required star, e.g. "Required". */
  readonly required: string;
  /** The text of the recommended pill, e.g. "Recommended". */
  readonly recommended: string;
}

/**
 * The marker after a field's label that says how much the schema asks for it; ported from
 * fairdata-form's field label (`sh:minCount` gives the red star, a recommended field the light
 * "Recommended" pill).
 *
 * - `required`: a star, hidden from assistive technology. A screen reader learns it from the
 *   control's `aria-required` instead (`FormFieldControl` sets it), so it isn't said twice.
 * - `recommended`: a pill with the word in it. Inside a `<label>` it becomes part of the control's
 *   name, as in the original, which is how a screen reader learns it at all.
 */
@Component({
  selector: 'ui-requirement-badge',
  templateUrl: './requirement-badge.html',
  styleUrl: './requirement-badge.scss',
})
export class RequirementBadge {
  readonly kind = input.required<Requirement>();
  readonly labels = input.required<RequirementBadgeLabels>();
}
