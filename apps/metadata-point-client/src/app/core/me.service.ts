import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import Keycloak from 'keycloak-js';
import { type Observable, of } from 'rxjs';
import { ConfigService } from './config.service';
import type { Me } from './me.model';

/**
 * Who is using the app: someone signed in, or a visitor reading what this Metadata Point publishes, which
 * needs no account. The one place that tells the two apart, so no page asks the server who an
 * anonymous visitor is (that answer is a 401, which `sessionExpiredInterceptor` would take for a
 * session that has ended).
 */
@Service()
export class MeService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly keycloak = inject(Keycloak);

  /**
   * Whether someone is signed in. Settled when the app starts (Keycloak's silent check runs
   * before it does) and changed only by signing in or out, which both reload the page.
   */
  get signedIn(): boolean {
    return this.keycloak.authenticated === true;
  }

  /** The signed-in person, or `null` for a visitor who is not signed in. */
  get(): Observable<Me | null> {
    return this.signedIn ? this.http.get<Me>(`${this.config.apiBaseUrl}/api/me`) : of(null);
  }
}
