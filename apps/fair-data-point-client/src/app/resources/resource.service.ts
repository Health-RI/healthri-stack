import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import {
  type FacetSearch,
  type FacetValues,
  type NumberBounds,
  FacetQueryParam,
  facetSearchToQueryParams,
} from '@health-ri/search-builder';
import { type Observable, map } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type {
  ResourcePage,
  ResourceSortDirection,
  ResourceSortField,
  ResourceSummary,
  ResourceTypeCount,
  ResourceWriteResult,
  SchemaValidationResult,
} from './resource.model';

/**
 * What narrows the resources a list, or the values a facet offers, draw on; every part is
 * optional. The same narrowing serves both, so a facet offers values from exactly the resources
 * the list is cut from.
 */
export interface ResourceScope {
  readonly schemaIds?: readonly string[];
  readonly text?: string;
  readonly type?: string;
  readonly mine?: boolean;
  /** Only resources linked to no schema; not to be combined with `schemaIds`. */
  readonly noSchema?: boolean;
  /** Only resources with no description. */
  readonly noDescription?: boolean;
  /** Only resources linked to a schema version that a newer release has replaced. */
  readonly outdatedSchema?: boolean;
  /** Only resources last updated before this day, as `YYYY-MM-DD`. */
  readonly updatedBefore?: string;
}

/** The slice of a list to fetch and the order it is in. */
export interface ResourcePaging {
  /** Counting from 1. */
  readonly page: number;
  readonly pageSize: number;
  readonly sort?: ResourceSortField;
  readonly direction?: ResourceSortDirection;
}

/** How many other records of one dataset the record page names; the rest it counts. */
const OTHER_RECORDS_PAGE_SIZE = 10;

/** The server's parameters for the field filters, which repeat once per value or range. */
const FACET_VALUE_PARAM = 'facet_value';
const FACET_RANGE_PARAM = 'facet_range';

/** Only parts that narrow are sent: an empty one is "no restriction", not "match none". */
function scopeParams(scope: ResourceScope): HttpParams {
  let params = new HttpParams();
  if (scope.schemaIds !== undefined && scope.schemaIds.length > 0) {
    params = params.set('schema_ids', scope.schemaIds.join(','));
  }
  const text = scope.text?.trim();
  if (text) {
    params = params.set('q', text);
  }
  if (scope.type) {
    params = params.set('type', scope.type);
  }
  if (scope.mine === true) {
    params = params.set('mine', 'true');
  }
  if (scope.noSchema === true) {
    params = params.set('no_schema', 'true');
  }
  if (scope.noDescription === true) {
    params = params.set('no_description', 'true');
  }
  if (scope.outdatedSchema === true) {
    params = params.set('outdated_schema', 'true');
  }
  if (scope.updatedBefore) {
    params = params.set('updated_before', scope.updatedBefore);
  }
  return params;
}

/**
 * The picks and ranges of a faceted search, in the form the server reads: each value as
 * `<field>|<value>`, each range as `<field>|<from>|<to>` - the same encoding the URL keeps them in.
 */
function facetParams(params: HttpParams, search: FacetSearch): HttpParams {
  const encoded = facetSearchToQueryParams(search);
  let result = params;
  for (const value of [encoded[FacetQueryParam.value] ?? []].flat()) {
    result = result.append(FACET_VALUE_PARAM, value);
  }
  for (const range of [encoded[FacetQueryParam.range] ?? []].flat()) {
    result = result.append(FACET_RANGE_PARAM, range);
  }
  return result;
}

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

@Service()
export class ResourceService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);

  /**
   * One page of the published resources `scope` and `search` narrow the catalogue to, in the order
   * `paging` asks for, with how many there are in all. The server applies every filter (including
   * the field filters, which it runs against the triple store) and cuts the page, so the browser
   * never holds more than one.
   *
   * Only `search`'s picks and ranges are used, as the field filters; its text is `scope.text`'s.
   */
  list(
    scope: ResourceScope,
    search: FacetSearch,
    paging: ResourcePaging,
  ): Observable<ResourcePage> {
    let params = facetParams(scopeParams(scope), search)
      .set('page', String(paging.page))
      .set('page_size', String(paging.pageSize));
    if (paging.sort) {
      params = params.set('sort', paging.sort);
    }
    if (paging.direction) {
      params = params.set('direction', paging.direction);
    }
    return this.http.get<ResourcePage>(`${this.config.apiBaseUrl}/api/resources`, { params });
  }

  /**
   * The other published records that describe `subjectIri` (the same dataset), besides the record
   * `exceptId`: the first page of them, and how many there are in all. Records created since the
   * server refuses a second record for one IRI never share one, so this finds the duplicates made
   * before that, for the record page to point at.
   */
  otherRecordsOf(subjectIri: string, exceptId: string): Observable<ResourcePage> {
    const params = new HttpParams()
      .set('subject_iri', subjectIri)
      .set('page', '1')
      .set('page_size', String(OTHER_RECORDS_PAGE_SIZE));
    return this.http.get<ResourcePage>(`${this.config.apiBaseUrl}/api/resources`, { params }).pipe(
      map((page) => {
        const items = page.items.filter((item) => item.id !== exceptId);
        return { ...page, items, total: page.total - (page.items.length - items.length) };
      }),
    );
  }

  /**
   * The values `field` has across the resources `scope` draws on, for a facet to offer: at most
   * 50, narrowed to those containing `contains`. `complete` says whether that is all of them.
   */
  facetValues(field: string, contains: string, scope: ResourceScope): Observable<FacetValues> {
    return this.http.get<FacetValues>(`${this.config.apiBaseUrl}/api/resources/facets/values`, {
      params: scopeParams(scope).set('field', field).set('contains', contains),
    });
  }

  /** The smallest and largest number `field` has across the resources `scope` draws on, if any. */
  facetBounds(field: string, scope: ResourceScope): Observable<NumberBounds | null> {
    return this.http
      .get<{
        min: number | null;
        max: number | null;
      }>(`${this.config.apiBaseUrl}/api/resources/facets/bounds`, {
        params: scopeParams(scope).set('field', field),
      })
      .pipe(map(({ min, max }) => (min === null || max === null ? null : { min, max })));
  }

  /** The properties the resources `scope` draws on have values for: the fields a facet can find something with. */
  usedFields(scope: ResourceScope): Observable<string[]> {
    return this.http.get<string[]>(`${this.config.apiBaseUrl}/api/resources/facets/used-fields`, {
      params: scopeParams(scope),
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
   * The shapes an edit of resource `id` is checked against: every schema version it is linked to,
   * each as released, merged into one Turtle graph (server-side:
   * `schema_composition::merge_released_versions`). The edit form is built from this.
   */
  getEffectiveShacl(id: string): Observable<string> {
    return this.http.get(`${this.config.apiBaseUrl}/api/resources/${id}/effective-shacl`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }

  /**
   * Dry-runs `update`'s own SHACL checks on an edit to resource `id`, with no side effect: the
   * schemas it is linked to, each at the version it is linked to (not the latest), exactly as
   * saving the edit would check them. Resolves with one `SchemaValidationResult` per linked
   * schema, like `validate`.
   */
  validateEdit(id: string, turtle: string): Observable<SchemaValidationResult[]> {
    return this.http.post<SchemaValidationResult[]>(
      `${this.config.apiBaseUrl}/api/resources/${id}/validate`,
      turtle,
      { headers: { 'Content-Type': RdfMediaType.turtle } },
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
