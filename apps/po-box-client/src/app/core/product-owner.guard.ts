import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { MeService } from './me.service';
import { isProductOwner } from './roles';

/**
 * Keeps someone without the Product Owner role off the chat and sends them to the home page, which
 * explains why there is nothing for them to do. The server enforces the role on every call; this
 * only avoids showing a page that could not work.
 */
export const productOwnerGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(MeService)
    .get()
    .pipe(map((me) => isProductOwner(me) || router.parseUrl('/')));
};
