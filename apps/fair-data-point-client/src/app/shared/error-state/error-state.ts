import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Button } from '@health-ri/ui';

/**
 * A page that could not be shown, with what happened and a way on: a heading, one sentence of
 * explanation, an optional "Try again", and a link out. Used for a missing page or record and for a
 * failed load, so none ends as a bare "Unable to load" with nowhere to go.
 */
@Component({
  selector: 'fdp-error-state',
  imports: [RouterLink, Button],
  templateUrl: './error-state.html',
  styleUrl: './error-state.scss',
})
export class ErrorState {
  readonly heading = input.required<string>();
  readonly message = input.required<string>();
  /** Where the way-out link goes, and what it says. */
  readonly backLink = input<readonly string[]>(['/resources']);
  readonly backLabel = input('Back to the catalogue');
  /** Offers "Try again" when true; the parent reloads what failed on `retry`. */
  readonly canRetry = input(false);
  readonly retry = output();
}
