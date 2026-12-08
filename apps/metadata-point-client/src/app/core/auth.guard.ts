import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { type AuthGuardData, createAuthGuard } from 'keycloak-angular';

/**
 * For the pages that change something (creating, editing, drafting): reading needs no account,
 * as `fair-data-point-server`'s open routes serve anyone, but saving does. Sends a visitor who is
 * not signed in to Keycloak login, then back to the page they asked for.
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
