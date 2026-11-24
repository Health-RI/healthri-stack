import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { MeService } from '../core/me.service';
import { FlashMessageService } from '../shared/flash-message/flash-message.service';
import { isAdmin } from './admin-permissions';

/** What someone who is not an admin is told when they land on an admin page. */
export const NOT_AN_ADMIN_MESSAGE = 'Only admins can see the audit log.';

/**
 * Keeps admin pages from people who may not use them, sending them home with a message. A
 * convenience, not security: the server refuses them anyway.
 */
export const adminGuard: CanActivateFn = () => {
  const router = inject(Router);
  const flash = inject(FlashMessageService);
  return inject(MeService)
    .get()
    .pipe(
      map((me) => {
        if (isAdmin(me)) {
          return true;
        }
        flash.show(NOT_AN_ADMIN_MESSAGE);
        return router.createUrlTree(['/']);
      }),
    );
};
