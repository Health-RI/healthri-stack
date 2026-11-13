import { Service, inject, signal } from '@angular/core';
import Keycloak from 'keycloak-js';

/**
 * Whether the signed-in session has ended while a page was open: the API turns a token it no
 * longer accepts away with a 401, and every request after that fails the same way. Left alone the
 * person sees a page that looks signed in and a generic "unable to load"; this lets the app say what
 * happened and offer the way out.
 */
@Service()
export class SessionService {
  private readonly keycloak = inject(Keycloak);

  /** True once the API has refused our token. */
  readonly expired = signal(false);

  markExpired(): void {
    this.expired.set(true);
  }

  /** Signs in again and comes back to the page the person was on. */
  signIn(): Promise<void> {
    return this.keycloak.login({ redirectUri: window.location.href });
  }
}
