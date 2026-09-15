import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type { CreatedId, ResourceSummary } from './resource.model';
import type { ValidationReport } from './validation-report.model';

@Service()
export class ResourceService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /**
   * `query`, if given, is a free-text search: only resources with at least one RDF property
   * whose value contains it (case-insensitive) come back — a SPARQL search the server runs
   * against the triple store, not a client-side filter over an already-fetched list (property
   * *values* only ever live in the triple store, never in this app). Omitted (or blank) is
   * exactly today's unfiltered list.
   */
  listForSchema(schemaId: string, query?: string): Observable<ResourceSummary[]> {
    const trimmed = query?.trim();
    return this.http.get<ResourceSummary[]>(
      `${this.config.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`,
      trimmed ? { params: { q: trimmed } } : {},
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

  /**
   * Submits a new resource's raw Turtle body against `schemaId`. The server validates it with
   * `ShaclValidator` before storing anything; a `422` (structured `ValidationReport` body, see
   * `validation-report.model.ts`) means the request reached the server fine but the RDF itself
   * doesn't conform — `ResourceEditor` is responsible for telling that apart from a genuine
   * request failure, not this service.
   */
  submit(schemaId: string, turtle: string): Observable<CreatedId> {
    return this.http.post<CreatedId>(
      `${this.config.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`,
      turtle,
      { headers: { 'Content-Type': RdfMediaType.turtle } },
    );
  }

  /**
   * Saves a resource as a draft instead of publishing it immediately: it still validates against
   * the schema, but it stays out of the normal list/search results until `publishDraft` is called.
   */
  createDraft(schemaId: string, turtle: string): Observable<CreatedId> {
    return this.http.post<CreatedId>(
      `${this.config.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources/draft`,
      turtle,
      { headers: { 'Content-Type': RdfMediaType.turtle } },
    );
  }

  /**
   * Replaces an existing resource's raw Turtle body. Same validation contract as `submit`.
   * `null`, not `void` — a `204 No Content` response body is genuinely `null`, not "nothing to
   * type" (`void` isn't valid as an explicit type argument here anyway).
   */
  update(id: string, turtle: string): Observable<null> {
    return this.http.put<null>(`${this.config.apiBaseUrl}/api/resources/${id}`, turtle, {
      headers: { 'Content-Type': RdfMediaType.turtle },
    });
  }

  /** Publishes a previously created draft resource so it can be listed and searched normally. */
  publishDraft(id: string): Observable<null> {
    return this.http.post<null>(`${this.config.apiBaseUrl}/api/resources/${id}/publish`, null);
  }

  /**
   * Dry-runs `submit`'s own SHACL check against `schemaId` with no side effect — nothing is
   * persisted or indexed either way. Always resolves with a `ValidationReport` (never a `422`,
   * unlike `submit`/`update`): a non-conforming document isn't this request failing, it's the
   * check succeeding at reporting that. Lets the generated form in `resource-editor` validate
   * as the user fills it in, not only when they actually submit.
   */
  validate(schemaId: string, turtle: string): Observable<ValidationReport> {
    return this.http.post<ValidationReport>(
      `${this.config.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources/validate`,
      turtle,
      { headers: { 'Content-Type': RdfMediaType.turtle } },
    );
  }
}
