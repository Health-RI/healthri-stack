import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { Template } from './chat.model';
import { ConfigService } from './config.service';

@Service()
export class TemplateService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /** The structure of every ticket type: what the empty ticket looks like before anything is drafted. */
  list(): Observable<Template[]> {
    return this.http.get<Template[]>(`${this.config.apiBaseUrl}/api/templates`);
  }
}
