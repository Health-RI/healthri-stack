import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type { CreateMetadataSchemaRequest, CreatedId, MetadataSchemaSummary } from './schema.model';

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
   * Creates a schema family's initial open draft — not a released version. There's no
   * client-facing draft view yet (that's milestone 6), so the returned id can't be navigated to
   * via `schema-detail` until it's released through `POST .../versions`.
   */
  create(request: CreateMetadataSchemaRequest): Observable<CreatedId> {
    return this.http.post<CreatedId>(this.baseUrl, request);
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
