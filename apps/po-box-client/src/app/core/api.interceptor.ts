import type { HttpInterceptorFn } from '@angular/common/http';
import { HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ConfigService } from './config.service';
import { SessionService } from './session.service';

const HTTP_UNAUTHORIZED = 401;
/** The one call that is expected to answer 401: it is how the app learns nobody is signed in. */
const ME_PATH = '/api/me';

/**
 * For calls to this app's own API only: sends the session cookie along (the API is on another
 * origin), and notes when a call finds the session gone, so the page can offer to sign in again.
 */
export const apiInterceptor: HttpInterceptorFn = (request, next) => {
  const config = inject(ConfigService);
  if (!request.url.startsWith(config.apiBaseUrl)) {
    return next(request);
  }
  const session = inject(SessionService);
  return next(request.clone({ withCredentials: true })).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === HTTP_UNAUTHORIZED &&
        !request.url.endsWith(ME_PATH)
      ) {
        session.markExpired();
      }
      return throwError(() => error);
    }),
  );
};
