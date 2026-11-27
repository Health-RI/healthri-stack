import { Component, input } from '@angular/core';

/** Whether a control's stored value passed validation; `null` while it is unchecked or empty. */
export type ControlValidity = 'valid' | 'invalid';

/**
 * The state of one control, drawn inside it at its inline end; ported from fairdata-form's
 * Bootstrap validation classes (`.is-valid`/`.is-invalid`) and its `.is-saving` spinner. Wrap the
 * control in it:
 *
 * ```html
 * <ui-control-state [validity]="validity()" [saving]="saving()">
 *   <input uiTextField uiFormFieldControl type="text" />
 * </ui-control-state>
 * ```
 *
 * - `valid`: a green check. The border stays neutral, so a form full of valid fields stays calm.
 * - `invalid`: a red alert icon and a red border.
 * - `saving`: a spinner in place of the validity icon while a save of this control is in flight;
 *   the border keeps its state, so the control doesn't flash on every keystroke pause. The spinner
 *   stays 500ms after `saving` turns false, so a fast save still registers as one (CSS only).
 *
 * Purely visual: the icons are hidden from assistive technology, because the meaning is already
 * said elsewhere (the control's `aria-invalid` and error text from `FormField`, the save from
 * `FieldSaveStatus`). So it has no words of its own and needs no labels. It never decides what is
 * valid or when a save runs.
 *
 * An `<input>` can't hold an element, so the original drew its icon as a background image; this
 * theme's colors are custom properties a CSS background image can't read (and a dark palette needs
 * other colors), so the icons are inline SVG laid over the control instead, and the control gets
 * room for them at its inline end.
 */
@Component({
  selector: 'ui-control-state',
  templateUrl: './control-state.html',
  styleUrl: './control-state.scss',
  host: {
    '[class.control-state--valid]': 'validity() === "valid"',
    '[class.control-state--invalid]': 'validity() === "invalid"',
    '[class.control-state--saving]': 'saving()',
    '[class.control-state--block]': 'block()',
  },
})
export class ControlState {
  readonly validity = input<ControlValidity | null>(null);
  readonly saving = input(false);
  /** Stretch the control to the full width of its column (a textarea, a long URL). */
  readonly block = input(false);
}
