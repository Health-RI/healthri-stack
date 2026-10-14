import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { type AuthGuardData, createAuthGuard } from 'keycloak-angular';

/**
 * Every route in this app needs this guard: `federated-catalog-server`'s `/api` (apart from the
 * SPARQL proxy other catalogs call) sits behind Keycloak auth, so there is no anonymous-browsing
 * mode. Sends an unauthenticated visitor to Keycloak login, then back to the route they
 * originally asked for.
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
