import type { HttpErrorResponse } from '@angular/common/http';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { catchError, forkJoin, map, of, switchMap, throwError } from 'rxjs';
import { ConfigService } from '../core/config.service';
import { RdfMediaType } from '../core/rdf-media-type';
import type { DraftRequest, DraftSummary } from './schema-draft.model';
import type {
  CompatibilityReport,
  GraphDiff,
  ReleaseRequest,
  ReleasedVersion,
  VersionPage,
  VersionSummary,
} from './schema-version.model';
import type {
  CreateMetadataSchemaRequest,
  CreatedId,
  MetadataSchemaPage,
  MetadataSchemaSummary,
  SchemaSort,
} from './schema.model';

/** The most schemas the server lets `ids` name, and a page hold: one request's worth. */
const MAX_PAGE_SIZE = 100;

/** Which page of schemas to ask for, narrowed and ordered as given; absent means the server's own. */
export interface SchemaListQuery {
  /** Matched against a schema's label and target classes, ignoring case. */
  text?: string;
  sort?: SchemaSort;
  direction?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

/** Which page of a schema's versions to ask for. */
export interface VersionListQuery {
  page?: number;
  pageSize?: number;
}

/** The query parameters of whichever of `values` are set. */
function paramsOf(values: Record<string, string | number | undefined>): HttpParams {
  let params = new HttpParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') {
      params = params.set(name, String(value));
    }
  }
  return params;
}

export interface OpenDraft {
  summary: DraftSummary;
  shaclDocument: string;
}

@Service()
export class SchemaService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly baseUrl = `${this.config.apiBaseUrl}/api/metadata-schemas`;

  /** One page of the schemas, narrowed and ordered by `query`. The server pages every list. */
  list(query: SchemaListQuery = {}): Observable<MetadataSchemaPage> {
    return this.http.get<MetadataSchemaPage>(this.baseUrl, {
      params: paramsOf({
        q: query.text?.trim(),
        sort: query.sort,
        direction: query.direction,
        page: query.page,
        page_size: query.pageSize,
      }),
    });
  }

  /**
   * The schemas with these ids (at most 100), in no particular order: how the ones a record is
   * linked to, or the ones a filter has chosen, are named without fetching the rest. Ids that
   * name no schema are left out.
   */
  find(ids: readonly string[]): Observable<MetadataSchemaSummary[]> {
    if (ids.length === 0) {
      return of([]);
    }
    return this.http
      .get<MetadataSchemaPage>(this.baseUrl, {
        params: paramsOf({ ids: ids.slice(0, MAX_PAGE_SIZE).join(','), page_size: MAX_PAGE_SIZE }),
      })
      .pipe(map((page) => page.items));
  }

  get(id: string): Observable<MetadataSchemaSummary> {
    return this.http.get<MetadataSchemaSummary>(`${this.baseUrl}/${id}`);
  }

  /**
   * Creates a schema family's initial open draft — not a released version. The caller navigates
   * to `schema-draft-editor` afterwards, not `schema-detail` (which only ever shows a family's
   * latest *released* version) — see `schema-editor`'s `submit` for that navigation.
   */
  create(request: CreateMetadataSchemaRequest): Observable<CreatedId> {
    return this.http.post<CreatedId>(this.baseUrl, request);
  }

  /**
   * Fetches the schema's own raw SHACL shapes graph by asking the server's content-negotiated
   * endpoint for Turtle instead of its default JSON summary — the same `Accept`-header trick
   * (`rdf_negotiation::negotiate`) that every RDF-or-JSON endpoint on this server shares.
   * Deliberately just this schema's *own* declared shape, not what it inherits via
   * `extend_schema_ids` — see `schema-detail`, which shows a family's own contribution on its
   * detail page. For the fully composed shape a submission is actually validated against, use
   * `getEffectiveShaclDocument` instead.
   */
  getShaclDocument(id: string): Observable<string> {
    return this.http.get(`${this.baseUrl}/${id}`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }

  /**
   * Fetches the shapes a *new* submission to this schema is actually validated against right
   * now: its current latest version merged with whatever it extends (server-side:
   * `schema_composition::resolve_validation_shacl`). `resource-editor`'s generated form uses
   * this — not `getShaclDocument` — so a field for an inherited required property (e.g. a base
   * shape's `dct:title`) actually appears, instead of only surfacing as an opaque validation
   * failure on submit.
   */
  getEffectiveShaclDocument(id: string): Observable<string> {
    return this.http.get(`${this.baseUrl}/${id}/effective-shacl`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }

  /**
   * Fetches the schema family's currently open draft — its JSON summary, then (only once that
   * succeeds) its raw SHACL document via the same content-negotiation trick as
   * `getShaclDocument`. `null`, not an error, if no draft is currently open — that's this
   * family's normal "nothing to edit yet" state, not a failure.
   */
  getDraft(schemaId: string): Observable<OpenDraft | null> {
    const draftUrl = `${this.baseUrl}/${schemaId}/draft`;
    return this.getDraftSummary(schemaId).pipe(
      switchMap((summary) =>
        summary === null
          ? of(null)
          : this.http
              .get(draftUrl, { headers: { Accept: RdfMediaType.turtle }, responseType: 'text' })
              .pipe(map((shaclDocument) => ({ summary, shaclDocument }))),
      ),
    );
  }

  /**
   * The open draft's JSON summary alone, without its SHACL: enough to know whether a draft is
   * open. `null`, not an error, when none is.
   */
  getDraftSummary(schemaId: string): Observable<DraftSummary | null> {
    return this.http
      .get<DraftSummary>(`${this.baseUrl}/${schemaId}/draft`)
      .pipe(
        catchError((error: HttpErrorResponse) =>
          error.status === 404 ? of(null) : throwError(() => error),
        ),
      );
  }

  /**
   * What a new draft starts from when none is open: the family's current released version (its
   * label, composition and own SHACL), so evolving a schema means editing it, not retyping it.
   * `null` when nothing has been released yet.
   */
  getCurrentAsDraft(schemaId: string): Observable<OpenDraft | null> {
    return forkJoin({
      current: this.get(schemaId),
      shaclDocument: this.getShaclDocument(schemaId),
    }).pipe(
      map(({ current, shaclDocument }) => ({
        summary: {
          schema_id: current.id,
          label: current.label,
          abstract_schema: current.abstract_schema,
          extend_schema_ids: current.extend_schema_ids,
          created_at: current.created_at,
          updated_at: current.created_at,
        },
        shaclDocument,
      })),
      // A family that was only ever a draft has no released version to start from.
      catchError((error: HttpErrorResponse) =>
        error.status === 404 ? of(null) : throwError(() => error),
      ),
    );
  }

  /** Opens a new draft for an existing, currently draft-less schema family. */
  createDraft(schemaId: string, request: DraftRequest): Observable<null> {
    return this.http.post<null>(`${this.baseUrl}/${schemaId}/draft`, request);
  }

  /** Saves changes to the schema family's currently open draft. */
  updateDraft(schemaId: string, request: DraftRequest): Observable<null> {
    return this.http.put<null>(`${this.baseUrl}/${schemaId}/draft`, request);
  }

  /** Discards the schema family's currently open draft without releasing it. */
  deleteDraft(schemaId: string): Observable<null> {
    return this.http.delete<null>(`${this.baseUrl}/${schemaId}/draft`);
  }

  /** One page of the schema's released versions, newest first. */
  listVersions(schemaId: string, query: VersionListQuery = {}): Observable<VersionPage> {
    return this.http.get<VersionPage>(`${this.baseUrl}/${schemaId}/versions`, {
      params: paramsOf({ page: query.page, page_size: query.pageSize }),
    });
  }

  /** Fetches one specific released version's JSON summary — `schema-version-detail`'s use. */
  getVersion(schemaId: string, version: string): Observable<VersionSummary> {
    return this.http.get<VersionSummary>(`${this.baseUrl}/${schemaId}/versions/${version}`);
  }

  /**
   * Fetches the shapes a resource linked to this released version is checked against: the
   * version's own shapes merged with what it extended when it was released (server-side:
   * `schema_composition::resolve_version_validation_shacl`). The version-pinned counterpart of
   * `getEffectiveShaclDocument`: `resource-editor` builds the edit form of a resource still on an
   * older version from this, so the form asks for what that version requires, not for what a
   * newer version added.
   */
  getVersionEffectiveShaclDocument(schemaId: string, version: string): Observable<string> {
    return this.http.get(`${this.baseUrl}/${schemaId}/versions/${version}/effective-shacl`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }

  /**
   * Fetches that same version's raw SHACL shapes graph via the same content-negotiation trick
   * as `getShaclDocument` — this version's own declared shape as it was at release time, not
   * the family's current one (which may have since moved on to a newer version).
   */
  getVersionShaclDocument(schemaId: string, version: string): Observable<string> {
    return this.http.get(`${this.baseUrl}/${schemaId}/versions/${version}`, {
      headers: { Accept: RdfMediaType.turtle },
      responseType: 'text',
    });
  }

  /**
   * Read-only preview: which of this family's resources (pinned to its current-latest version)
   * would stop conforming if the open draft were released right now. Nothing persisted, no
   * effect on release itself.
   */
  getCompatibility(schemaId: string): Observable<CompatibilityReport> {
    return this.http.get<CompatibilityReport>(`${this.baseUrl}/${schemaId}/draft/compatibility`);
  }

  /** Releases the schema family's open draft as a new immutable version. */
  releaseVersion(schemaId: string, request: ReleaseRequest): Observable<ReleasedVersion> {
    return this.http.post<ReleasedVersion>(`${this.baseUrl}/${schemaId}/versions`, request);
  }

  /**
   * Structural diff between any two of this family's released versions. The server's own compare
   * endpoint (`GET /schema-version-diff`) addresses versions by their own row id, not by
   * `schema_id`+version string, since it isn't restricted to comparing within one family — so
   * this resolves both version strings to their ids first, then calls it.
   */
  compareVersions(schemaId: string, from: string, to: string): Observable<GraphDiff> {
    return forkJoin([this.getVersion(schemaId, from), this.getVersion(schemaId, to)]).pipe(
      switchMap(([fromVersion, toVersion]) =>
        this.http.get<GraphDiff>(`${this.config.apiBaseUrl}/api/schema-version-diff`, {
          params: { from: fromVersion.id, to: toVersion.id },
        }),
      ),
    );
  }
}
