import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Service, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, firstValueFrom, map, of, throwError, type Observable } from 'rxjs';
import { ConfigService } from './config.service';
import type { Me } from './me.model';
import { PageNavigation } from './page-navigation';

/** The status the server answers a request without a session with. */
const HTTP_UNAUTHORIZED = 401;

/** The page's path without its query or fragment: where to come back to, minus an old outcome. */
export function pathOnly(url: string): string {
  return url.split(/[?#]/)[0];
}

/**
 * Whether the person is signed in to PO Box, and signing in and out. Signing in is signing in to
 * Atlassian: the browser is sent to the server's sign-in address, which sends it on to Atlassian
 * and, once the person has approved, back here with a session cookie the browser keeps and script
 * never sees. So all this learns is who the person is (`GET /api/me`) or that there is nobody.
 */
@Service()
export class SessionService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly router = inject(Router);
  private readonly navigation = inject(PageNavigation);

  private readonly version = signal(0);

  /** Set when a call found the session gone, so the page can say so instead of just failing. */
  readonly expired = signal(false);

  /** Who is signed in, `null` when nobody is. */
  readonly me = rxResource({
    params: () => this.version(),
    stream: () => this.current(),
  });

  /** True only once the server has said who it is; unknown counts as signed out. */
  readonly signedIn = computed(() => this.me.hasValue() && this.me.value() !== null);

  /** Asks the server who is signed in now: `null` for nobody, an error for anything else. */
  current(): Observable<Me | null> {
    return this.http
      .get<Me>(`${this.config.apiBaseUrl}/api/me`)
      .pipe(
        catchError((error: unknown) =>
          error instanceof HttpErrorResponse && error.status === HTTP_UNAUTHORIZED
            ? of(null)
            : throwError(() => error),
        ),
      );
  }

  /** Whether someone is signed in; when not, sends the browser to sign in and back to `returnTo`. */
  requireSignIn(returnTo: string): Observable<boolean> {
    return this.current().pipe(
      map((me) => {
        if (me === null) {
          this.login(returnTo);
        }
        return me !== null;
      }),
    );
  }

  /** A call came back 401: the session has ended. */
  markExpired(): void {
    this.expired.set(true);
  }

  /** Sends the browser to sign in with Atlassian and back to `returnTo` (this page by default). */
  login(returnTo: string = this.router.url): void {
    const query = new URLSearchParams({ return_to: pathOnly(returnTo) });
    this.navigation.go(`${this.config.apiBaseUrl}/oauth/atlassian/login?${query.toString()}`);
  }

  /** Ends the session on the server (which also forgets the Atlassian tokens), then asks again. */
  async logout(): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.apiBaseUrl}/api/auth/logout`, null));
    this.expired.set(false);
    this.version.update((version) => version + 1);
    await this.router.navigateByUrl('/');
  }
}
