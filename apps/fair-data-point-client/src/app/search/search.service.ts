import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { SparqlMediaType } from '../core/sparql-media-type';

@Service()
export class SearchService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /**
   * Runs a SPARQL query against `/search/sparql`, returned as raw text — `sparql-result.model`
   * is responsible for interpreting it, not this service.
   */
  query(sparql: string): Observable<string> {
    return this.http.get(`${this.config.apiBaseUrl}/api/search/sparql`, {
      params: { query: sparql },
      headers: { Accept: SparqlMediaType.resultsJson },
      responseType: 'text',
    });
  }
}
