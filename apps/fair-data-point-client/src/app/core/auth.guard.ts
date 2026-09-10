import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { type AuthGuardData, createAuthGuard } from 'keycloak-angular';

/**
 * Every route in this app currently needs this guard: `fair-data-point-server`'s whole `/api`
 * router sits behind Keycloak auth (see its `main.rs`), so there is no anonymous-browsing mode
 * to fall back to yet. Sends an unauthenticated visitor to Keycloak login, then back to the
 * route they originally asked for.
 */
const isAccessAllowed = async (
  _route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
  { authenticated, keycloak }: AuthGuardData,
): Promise<boolean> => {
  if (!authenticated) {
    await keycloak.login({ redirectUri: `${window.location.origin}${state.url}` });
  }
  return authenticated;
};

export const authGuard = createAuthGuard(isAccessAllowed);
