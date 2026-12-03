import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { type Observable, map, of } from 'rxjs';
import type { Draft, DraftReadiness } from './chat.model';
import type { components } from './api-types';
import { ConfigService } from './config.service';

type DraftsCheck = components['schemas']['DraftsCheck'];

/**
 * Asks the server whether each draft could be created as it stands (`POST /drafts/check`). The
 * server applies the rule creating a ticket applies; the client never works readiness out itself.
 */
@Service()
export class DraftReadinessService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** Each draft's readiness, in the order given. No drafts, no request. */
  check(productId: string, drafts: readonly Draft[]): Observable<DraftReadiness[]> {
    if (drafts.length === 0) {
      return of([]);
    }
    return this.http
      .post<DraftsCheck>(`${this.config.apiBaseUrl}/api/drafts/check`, {
        product_id: productId,
        drafts,
      })
      .pipe(map((response) => response.drafts));
  }
}
