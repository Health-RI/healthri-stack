import { inject } from '@angular/core';
import type { CanActivateFn } from '@angular/router';
import { SessionService } from './session.service';

/**
 * Keeps the product pages for someone who is signed in. The server refuses every call without a
 * session; this sends a visitor to sign in with Atlassian and then back to the page they asked
 * for, instead of showing a page that could not work.
 */
export const authGuard: CanActivateFn = (_route, state) =>
  inject(SessionService).requireSignIn(state.url);
