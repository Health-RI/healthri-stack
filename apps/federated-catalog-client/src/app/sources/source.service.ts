import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import type { Source, SourcePayload } from './source.model';

/** HTTP access to `federated-catalog-server`'s `/api/sources`. */
@Service()
export class SourceService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  private get url(): string {
    return `${this.config.apiBaseUrl}/api/sources`;
  }

  list(): Observable<Source[]> {
    return this.http.get<Source[]>(this.url);
  }

  create(payload: SourcePayload): Observable<Source> {
    return this.http.post<Source>(this.url, payload);
  }

  update(id: string, payload: SourcePayload): Observable<null> {
    return this.http.put<null>(`${this.url}/${id}`, payload);
  }

  remove(id: string): Observable<null> {
    return this.http.delete<null>(`${this.url}/${id}`);
  }

  checkHealth(id: string): Observable<Source> {
    return this.http.post<Source>(`${this.url}/${id}/health-check`, null);
  }

  checkAllHealth(): Observable<Source[]> {
    return this.http.post<Source[]>(`${this.url}/health-check`, null);
  }
}
