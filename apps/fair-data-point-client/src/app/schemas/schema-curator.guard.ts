import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { MeService } from '../core/me.service';
import { FlashMessageService } from '../shared/flash-message/flash-message.service';
import { mayChangeSchemas } from './schema-permissions';

/** What a person who may not change schemas is told when they land on a page that would. */
export const NOT_A_CURATOR_MESSAGE = 'Only schema curators can change schemas.';

/**
 * Keeps a page that changes schemas (creating one, editing its draft) from people who may not use
 * it, sending them to the list with a message. A convenience, not security: the server refuses the
 * change anyway. If who is signed in cannot be found out the page opens, and the server decides.
 */
export const schemaCuratorGuard: CanActivateFn = () => {
  const router = inject(Router);
  const flash = inject(FlashMessageService);
  return inject(MeService)
    .get()
    .pipe(
      map((me) => {
        if (mayChangeSchemas(me ?? undefined)) {
          return true;
        }
        flash.show(NOT_A_CURATOR_MESSAGE);
        return router.createUrlTree(['/schemas']);
      }),
      catchError(() => of(true)),
    );
};
