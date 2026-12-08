import { type HttpInterceptorFn, HttpStatusCode } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { ConfigService } from './config.service';
import { SessionService } from './session.service';

/**
 * Notes when our own API turns a request away as unauthenticated, so `SessionNotice` can tell the
 * person to sign in again. Only responses from this app's API count: another service's 401 says
 * nothing about our session.
 */
export const sessionExpiredInterceptor: HttpInterceptorFn = (request, next) => {
  const apiBaseUrl = inject(ConfigService).apiBaseUrl;
  const session = inject(SessionService);
  return next(request).pipe(
    tap({
      error: (error: unknown) => {
        if (
          request.url.startsWith(apiBaseUrl) &&
          (error as { status?: number }).status === HttpStatusCode.Unauthorized
        ) {
          session.markExpired();
        }
      },
    }),
  );
};
