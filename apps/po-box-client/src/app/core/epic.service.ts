import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { Draft, EpicPage, EpicSuggestion } from './chat.model';
import { ConfigService } from './config.service';

export interface EpicListQuery {
  /** Only epics whose key or summary contains this text. */
  text: string;
  pageSize: number;
}

@Service()
export class EpicService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private epicsUrl(productId: string): string {
    return `${this.config.apiBaseUrl}/api/products/${encodeURIComponent(productId)}/epics`;
  }

  /** One page of the product's open epics, matching `query.text` when it has any. */
  list(productId: string, query: EpicListQuery): Observable<EpicPage> {
    let params = new HttpParams().set('page_size', query.pageSize);
    const text = query.text.trim();
    if (text !== '') {
      params = params.set('q', text);
    }
    return this.http.get<EpicPage>(this.epicsUrl(productId), { params });
  }

  /** The epic the assistant would file this draft under; only ever a suggestion for the person to confirm. */
  suggest(productId: string, draft: Draft): Observable<EpicSuggestion> {
    return this.http.post<EpicSuggestion>(`${this.epicsUrl(productId)}/suggest`, { draft });
  }
}
