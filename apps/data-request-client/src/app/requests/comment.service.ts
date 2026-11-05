import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type { Comment } from '../core/request.model';

/** The HTTP calls to a request's conversation, and nothing else. */
@Service()
export class CommentService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private url(requestId: string): string {
    return `${this.config.apiBaseUrl}/api/requests/${requestId}/comments`;
  }

  /** The messages on a request, oldest first. */
  list(requestId: string): Observable<Comment[]> {
    return this.http.get<Comment[]>(this.url(requestId));
  }

  add(requestId: string, text: string): Observable<Comment> {
    return this.http.post<Comment>(this.url(requestId), { text });
  }
}
