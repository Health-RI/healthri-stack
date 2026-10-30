import { Component, input, output } from '@angular/core';

export type StepState = 'current' | 'complete' | 'incomplete' | 'error';

export interface StepperStep {
  readonly id: string;
  readonly label: string;
  readonly state: StepState;
  /** Whether the user may jump straight to this step (a step too far ahead usually can't be). */
  readonly reachable: boolean;
}

/**
 * The progress indicator of a multi-step form: an ordered list of steps, each a button, showing
 * where the user is and which steps are done or have problems. Purely presentational: it renders
 * the `steps` it's given (state included) and emits `stepSelected` when one is chosen; which step
 * is current, whether one is complete, and whether one is reachable are the consumer's rules.
 *
 * A step's state is shown by color *and* announced as text (`stateLabels`), so it never rests on
 * color alone. The text is a required input rather than built in, so it stays the app's to word.
 */
@Component({
  selector: 'ui-stepper',
  templateUrl: './stepper.html',
  styleUrl: './stepper.scss',
})
export class Stepper {
  /** The accessible name of the navigation landmark, e.g. "Request progress". */
  readonly ariaLabel = input.required<string>();
  readonly steps = input.required<readonly StepperStep[]>();
  /** The words a screen reader gets for each state, e.g. `{ complete: 'completed', ... }`. */
  readonly stateLabels = input.required<Readonly<Record<StepState, string>>>();

  readonly stepSelected = output<string>();
}
