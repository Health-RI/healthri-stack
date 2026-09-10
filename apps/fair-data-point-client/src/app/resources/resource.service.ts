import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type { ResourceSummary } from './resource.model';

@Service()
export class ResourceService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  listForSchema(schemaId: string): Observable<ResourceSummary[]> {
    return this.http.get<ResourceSummary[]>(
      `${this.config.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`,
    );
  }

  get(id: string): Observable<ResourceSummary> {
    return this.http.get<ResourceSummary>(`${this.config.apiBaseUrl}/api/resources/${id}`);
  }

  /**
   * Fetches the resource's raw RDF document via the same content-negotiation trick as
   * `SchemaService.getShaclDocument` — see `RdfMediaType`.
   */
  getRdfDocument(id: string): Observable<string> {
    return this.http.get(`${this.config.apiBaseUrl}/api/resources/${id}`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }
}
