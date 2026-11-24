import { HttpClient, HttpParams } from '@angular/common/http';
import { Service, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { type ParamMap, Router } from '@angular/router';
import { pageRange } from '@health-ri/ui';
import { ConfigService } from '../../core/config.service';
import {
  type ListPaging,
  fetchPageOrLast,
  pagingQueryParams,
  requestedPage,
  requestedPageSize,
} from '../../core/list-paging';
import { routerQuery } from '../../core/router-query';
import { RECORD_ROUTES, isAuditAction, isRecordKind } from './audit-log-labels';
import type { AuditAction, AuditEntry, AuditLogPage, Outcome, RecordKind } from './audit-log.model';

/** The URL query parameters the filters are kept in. */
export const AUDIT_PERSON_QUERY_PARAM = 'person';
export const AUDIT_ACTION_QUERY_PARAM = 'action';
export const AUDIT_KIND_QUERY_PARAM = 'kind';
export const AUDIT_FROM_QUERY_PARAM = 'from';
export const AUDIT_TO_QUERY_PARAM = 'to';

/** Which entries are shown. An empty string is a filter that is off. */
export interface AuditLogFilters {
  /** Text the person's username contains. */
  person: string;
  action: AuditAction | '';
  kind: RecordKind | '';
  /** The first day included, `YYYY-MM-DD`. */
  from: string;
  /** The last day included, whole, `YYYY-MM-DD`. */
  to: string;
}

export const EMPTY_FILTERS: AuditLogFilters = {
  person: '',
  action: '',
  kind: '',
  from: '',
  to: '',
};

/** The two outcomes an entry can have (the server's `Outcome`). */
const DONE: Outcome = 'done';
const REFUSED: Outcome = 'refused';

/** A day as an `<input type="date">` gives it. Anything else in the URL is ignored. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function filtersFrom(query: ParamMap): AuditLogFilters {
  const action = query.get(AUDIT_ACTION_QUERY_PARAM) ?? '';
  const kind = query.get(AUDIT_KIND_QUERY_PARAM) ?? '';
  const day = (name: string): string => {
    const value = query.get(name) ?? '';
    return ISO_DAY.test(value) ? value : '';
  };
  return {
    person: (query.get(AUDIT_PERSON_QUERY_PARAM) ?? '').trim(),
    action: isAuditAction(action) ? action : '',
    kind: isRecordKind(kind) ? kind : '',
    from: day(AUDIT_FROM_QUERY_PARAM),
    to: day(AUDIT_TO_QUERY_PARAM),
  };
}

/**
 * The audit log as the URL asks for it: filtered and cut into pages by the server, newest first.
 * The filters and the page live in the URL, so a view survives a reload and can be shared with
 * another admin.
 */
@Service()
export class AuditLogService {
  private readonly http = inject(HttpClient);
  private readonly config = inject(ConfigService);
  private readonly router = inject(Router);
  private readonly url = `${this.config.apiBaseUrl}/api/audit-log`;

  private readonly query = routerQuery(this.router);

  readonly filters = computed(() => filtersFrom(this.query()));
  readonly pageSize = computed(() => requestedPageSize(this.query()));
  private readonly requestedPage = computed(() => requestedPage(this.query()));

  /** The one page of entries the URL asks for. */
  readonly results = rxResource({
    params: () => ({
      filters: this.filters(),
      page: this.requestedPage(),
      pageSize: this.pageSize(),
    }),
    stream: ({ params }) =>
      fetchPageOrLast<AuditLogPage>(
        (page) => this.fetch(params.filters, page, params.pageSize),
        params.page,
        params.pageSize,
      ),
  });

  readonly total = computed(() => this.results.value()?.total ?? 0);
  readonly entries = computed(() => this.results.value()?.items ?? []);
  readonly page = computed(() => this.results.value()?.page ?? 1);
  readonly pageRange = computed(() => pageRange(this.page(), this.pageSize(), this.total()));
  readonly paging = computed((): ListPaging => ({ page: this.page(), pageSize: this.pageSize() }));

  /** The URL query for a view, leaving out the filters that are off and the default paging. */
  queryParams(filters: AuditLogFilters, paging: ListPaging): Record<string, string | undefined> {
    const set = (value: string): string | undefined =>
      value.trim() === '' ? undefined : value.trim();
    return {
      [AUDIT_PERSON_QUERY_PARAM]: set(filters.person),
      [AUDIT_ACTION_QUERY_PARAM]: set(filters.action),
      [AUDIT_KIND_QUERY_PARAM]: set(filters.kind),
      [AUDIT_FROM_QUERY_PARAM]: set(filters.from),
      [AUDIT_TO_QUERY_PARAM]: set(filters.to),
      ...pagingQueryParams(paging),
    };
  }

  /** The route of the record an entry is about, or `null` when it no longer exists. */
  recordLink(entry: AuditEntry): readonly string[] | null {
    return entry.record_exists ? [RECORD_ROUTES[entry.record_kind], entry.record_id] : null;
  }

  /** Whether the entry is a change someone was not allowed to make. */
  isRefused(entry: AuditEntry): boolean {
    return entry.outcome === REFUSED;
  }

  /**
   * Whether the record an entry is about has since been deleted. A refused attempt to create
   * something never made a record, so its record is missing without having been deleted.
   */
  isDeleted(entry: AuditEntry): boolean {
    return !entry.record_exists && entry.outcome === DONE;
  }

  private fetch(filters: AuditLogFilters, page: number, pageSize: number) {
    let params = new HttpParams().set('page', page).set('page_size', pageSize);
    const add = (name: string, value: string): void => {
      if (value !== '') {
        params = params.set(name, value);
      }
    };
    add('person', filters.person);
    add('action', filters.action);
    add('record_kind', filters.kind);
    add('from', filters.from);
    add('to', filters.to);
    return this.http.get<AuditLogPage>(this.url, { params });
  }
}
