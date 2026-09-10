import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type { MetadataSchemaSummary } from './schema.model';

@Service()
export class SchemaService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly baseUrl = `${this.config.apiBaseUrl}/api/metadata-schemas`;

  list(): Observable<MetadataSchemaSummary[]> {
    return this.http.get<MetadataSchemaSummary[]>(this.baseUrl);
  }

  get(id: string): Observable<MetadataSchemaSummary> {
    return this.http.get<MetadataSchemaSummary>(`${this.baseUrl}/${id}`);
  }

  /**
   * Fetches the schema's raw SHACL shapes graph by asking the server's content-negotiated
   * endpoint for Turtle instead of its default JSON summary — the same `Accept`-header trick
   * (`dcat::rdf_response::negotiate`) that every RDF-or-JSON endpoint on this server shares.
   */
  getShaclDocument(id: string): Observable<string> {
    return this.http.get(`${this.baseUrl}/${id}`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }
}
