import { Component, input } from '@angular/core';

/**
 * Inline error surface for a failed request. Used instead of `window.alert()` — see the
 * `angular-keycloak-app` skill's ban on native dialogs.
 */
@Component({
  selector: 'fdp-error-banner',
  imports: [],
  templateUrl: './error-banner.html',
  styleUrl: './error-banner.scss',
})
export class ErrorBanner {
  readonly message = input.required<string>();
}
