import { inject } from '@angular/core';
import { Router, type CanActivateFn, type UrlTree } from '@angular/router';
import { map } from 'rxjs';
import { SessionService } from './session.service';

/**
 * Keeps the edit screen for a person the server says may change the products and projects. Someone
 * who is not signed in is sent to sign in and back; someone signed in who may not edit goes to the
 * home page. This only decides what is shown: the server answers `403` to every call of the edit
 * routes from anyone else.
 */
export const productEditorGuard: CanActivateFn = (_route, state) => {
  const session = inject(SessionService);
  const router = inject(Router);
  return session.current().pipe(
    map((me): boolean | UrlTree => {
      if (me === null) {
        session.login(state.url);
        return false;
      }
      return me.can_edit_products ? true : router.parseUrl('/');
    }),
  );
};
