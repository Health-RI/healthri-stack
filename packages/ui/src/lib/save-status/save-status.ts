import { Component, input } from '@angular/core';
import { StatusIcon } from '../status-icon/status-icon';

/** Whether the form's draft is stored: `saving` while a save is under way, `error` when one failed. */
export type SaveStatusState = 'idle' | 'saving' | 'saved' | 'error';

/** The words of each state; the app's to word, as with `Stepper`'s `stateLabels`. */
export interface SaveStatusLabels {
  /** e.g. "Saving…" */
  readonly saving: string;
  /** e.g. "Saved" */
  readonly saved: string;
  /** e.g. "Not saved" */
  readonly error: string;
}

/**
 * The quiet "Saving… / Saved / Not saved" line of a form that saves as the user types, ported from
 * fairdata-form's header indicator. Purely presentational: `state` says what is true (the consumer's
 * autosave service decides that), and this component only decides how it is shown:
 *
 * - "Saving…" appears only once a save has taken longer than a moment, so a fast save goes
 *   straight to "Saved" instead of flashing on every keystroke.
 * - "Saved" fades out after a few seconds, while `state` may well stay `saved`: the draft is still
 *   stored, the reassurance just needn't stay on screen.
 * - "Not saved" stays until the state changes.
 *
 * Both timings are CSS (`save-status.scss`), and each state's element is created anew when the
 * state changes, which restarts them; with reduced motion the words switch without fading. The
 * host is a `status` live region, so a screen reader hears each change without losing its place.
 */
@Component({
  selector: 'ui-save-status',
  imports: [StatusIcon],
  templateUrl: './save-status.html',
  styleUrl: './save-status.scss',
  host: { role: 'status' },
})
export class SaveStatus {
  readonly state = input<SaveStatusState>('idle');
  readonly labels = input.required<SaveStatusLabels>();
}
