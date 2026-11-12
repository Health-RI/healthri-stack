import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type {
  ResourceSummary,
  ResourceTypeCount,
  ResourceWriteResult,
  SchemaValidationResult,
} from './resource.model';

/**
 * `undefined` schema ids means "don't send `schema_ids` at all" (the server treats an absent
 * param differently from an explicitly empty one on `update` — see `ResourceService.update`'s
 * own doc comment), so this only ever sets the param when a real list was given, never as `''`.
 */
function schemaLinkParams(schemaIds: string[] | undefined, force = false): HttpParams {
  let params = new HttpParams();
  if (schemaIds !== undefined) {
    params = params.set('schema_ids', schemaIds.join(','));
  }
  if (force) {
    params = params.set('force', 'true');
  }
  return params;
}

/** What `ResourceService.list` can narrow by; every part is optional. */
export interface ResourceListFilter {
  readonly schemaIds?: readonly string[];
  readonly text?: string;
  readonly type?: string;
  readonly mine?: boolean;
}

/** Only parts that narrow the list are sent: an empty one is "no restriction", not "match none". */
function listParams(filter: ResourceListFilter): HttpParams {
  let params = new HttpParams();
  if (filter.schemaIds !== undefined && filter.schemaIds.length > 0) {
    params = params.set('schema_ids', filter.schemaIds.join(','));
  }
  const text = filter.text?.trim();
  if (text) {
    params = params.set('q', text);
  }
  if (filter.type) {
    params = params.set('type', filter.type);
  }
  if (filter.mine === true) {
    params = params.set('mine', 'true');
  }
  return params;
}

@Service()
export class ResourceService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /**
   * Lists published resources, narrowed by whichever of `filter`'s parts are given: linked to any
   * of `schemaIds` (an "any of" match, not "all of"), containing `text` in any literal, having
   * `type` as the type of their own node, or owned by the caller (`mine`).
   */
  list(filter: ResourceListFilter = {}): Observable<ResourceSummary[]> {
    return this.http.get<ResourceSummary[]>(`${this.config.apiBaseUrl}/api/resources`, {
      params: listParams(filter),
    });
  }

  /** The resource types in use and how many resources each has, most common first. */
  listTypes(): Observable<ResourceTypeCount[]> {
    return this.http.get<ResourceTypeCount[]>(`${this.config.apiBaseUrl}/api/resources/types`);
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
   * Submits a new resource's raw Turtle body, optionally checked against `schemaIds` at once.
   * The resource is always created — only schemas it actually conforms to end up linked. Without
   * `force`, any requested schema failing to conform blocks the whole request (`422`, body is a
   * `SchemaValidationResult[]`, one entry per requested schema).
   */
  submit(schemaIds: string[], turtle: string, force = false): Observable<ResourceWriteResult> {
    return this.http.post<ResourceWriteResult>(`${this.config.apiBaseUrl}/api/resources`, turtle, {
      headers: { 'Content-Type': RdfMediaType.turtle },
      params: schemaLinkParams(schemaIds, force),
    });
  }

  /**
   * Saves a resource as a draft instead of publishing it immediately: it still validates against
   * `schemaIds`, but it stays out of the normal list/search results until `publishDraft` is called.
   */
  createDraft(schemaIds: string[], turtle: string, force = false): Observable<ResourceWriteResult> {
    return this.http.post<ResourceWriteResult>(
      `${this.config.apiBaseUrl}/api/resources/draft`,
      turtle,
      {
        headers: { 'Content-Type': RdfMediaType.turtle },
        params: schemaLinkParams(schemaIds, force),
      },
    );
  }

  /**
   * Replaces an existing resource's raw Turtle body. `schemaIds` omitted re-checks exactly the
   * schemas already linked (an edit shouldn't silently touch associations nobody asked about —
   * use `linkSchema`/`unlinkSchema` for that); an explicit (possibly empty) list replaces the
   * linked set outright. Same `force`/`422` contract as `submit`.
   */
  update(id: string, turtle: string, schemaIds?: string[], force = false): Observable<null> {
    return this.http.put<null>(`${this.config.apiBaseUrl}/api/resources/${id}`, turtle, {
      headers: { 'Content-Type': RdfMediaType.turtle },
      params: schemaLinkParams(schemaIds, force),
    });
  }

  /** Publishes a previously created draft resource so it can be listed and searched normally. */
  publishDraft(id: string, force = false): Observable<null> {
    const params = force ? new HttpParams().set('force', 'true') : undefined;
    return this.http.post<null>(`${this.config.apiBaseUrl}/api/resources/${id}/publish`, null, {
      params,
    });
  }

  /**
   * Dry-runs `submit`'s own SHACL checks against `schemaIds` with no side effect — nothing is
   * persisted or indexed either way. Always resolves with one `SchemaValidationResult` per
   * requested schema (never a `422`, unlike `submit`/`update`): a non-conforming document isn't
   * this request failing, it's the check succeeding at reporting that.
   */
  validate(schemaIds: string[], turtle: string): Observable<SchemaValidationResult[]> {
    return this.http.post<SchemaValidationResult[]>(
      `${this.config.apiBaseUrl}/api/resources/validate`,
      turtle,
      { headers: { 'Content-Type': RdfMediaType.turtle }, params: schemaLinkParams(schemaIds) },
    );
  }

  /**
   * Attempts to link `resourceId` to `schemaId`'s current-latest version. Only ever succeeds when
   * the resource's stored document actually conforms — there's no `force` here, unlike
   * `submit`/`update`'s override of a resource's own persistence.
   */
  linkSchema(resourceId: string, schemaId: string): Observable<null> {
    return this.http.post<null>(
      `${this.config.apiBaseUrl}/api/resources/${resourceId}/schema-links/${schemaId}`,
      null,
    );
  }

  /** Removes `resourceId`'s link to `schemaId`, if one exists. Always succeeds. */
  unlinkSchema(resourceId: string, schemaId: string): Observable<null> {
    return this.http.delete<null>(
      `${this.config.apiBaseUrl}/api/resources/${resourceId}/schema-links/${schemaId}`,
    );
  }
}
