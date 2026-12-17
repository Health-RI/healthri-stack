import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { CreatedTicket, Draft, TicketPreview, TokenUsage } from './chat.model';
import { ConfigService } from './config.service';

@Service()
export class TicketService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** What creating the draft would do and what still stops it. Creates nothing. */
  preview(productId: string, draft: Draft, epicKey: string | null): Observable<TicketPreview> {
    return this.http.post<TicketPreview>(`${this.config.apiBaseUrl}/api/tickets/preview`, {
      product_id: productId,
      draft,
      epic_key: epicKey,
    });
  }

  /**
   * Creates the ticket in Jira. `attemptKey` identifies this attempt: sending the same key again
   * (a retry after a timeout) returns the ticket the first request made instead of a second one.
   * `usage` is what the conversation behind the draft cost in tokens, for the server's ticket log;
   * `null` when nothing was counted.
   */
  create(
    productId: string,
    draft: Draft,
    epicKey: string,
    attemptKey: string,
    usage: TokenUsage | null,
  ): Observable<CreatedTicket> {
    return this.http.post<CreatedTicket>(`${this.config.apiBaseUrl}/api/tickets`, {
      product_id: productId,
      draft,
      epic_key: epicKey,
      idempotency_key: attemptKey,
      usage,
    });
  }

  /** A fresh key for one attempt to create one ticket. */
  newAttemptKey(): string {
    return crypto.randomUUID();
  }
}
