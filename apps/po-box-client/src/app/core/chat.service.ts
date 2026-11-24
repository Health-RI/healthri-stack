import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { ChatRequest, ChatResponse } from './chat.model';
import { ConfigService } from './config.service';

@Service()
export class ChatService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** One turn: the conversation and drafts so far in, the assistant's reply and the new drafts out. */
  send(request: ChatRequest): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(`${this.config.apiBaseUrl}/api/chat`, request);
  }
}
