import { Service, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { pageRange } from '@health-ri/ui';
import {
  type ListPaging,
  fetchPageOrLast,
  pagingQueryParams,
  requestedPage,
  requestedPageSize,
} from '../../core/list-paging';
import { routerQuery } from '../../core/router-query';
import type { MetadataSchemaPage } from '../schema.model';
import { SchemaService } from '../schema.service';
import { DEFAULT_SCHEMA_SORT, type SchemaSortOption, schemaSortFromKey } from './schema-list-sort';

/** The URL query parameter holding the text the list is narrowed by. */
export const SCHEMA_SEARCH_QUERY_PARAM = 'q';

/** The URL query parameter holding the key of the ordering (see `SCHEMA_SORT_OPTIONS`). */
export const SCHEMA_SORT_QUERY_PARAM = 'sort';

/**
 * The list of schemas as the URL asks for it: narrowed by text, ordered, and cut into pages, all
 * by the server, so the browser holds one page however many schemas there are. The text, order,
 * page and page size live in the URL, so a view survives a reload and can be shared.
 */
@Service()
export class SchemaListService {
  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);

  private readonly query = routerQuery(this.router);

  readonly text = computed(() => this.query().get(SCHEMA_SEARCH_QUERY_PARAM) ?? '');
  readonly sort = computed(() => schemaSortFromKey(this.query().get(SCHEMA_SORT_QUERY_PARAM)));
  readonly pageSize = computed(() => requestedPageSize(this.query()));
  private readonly requestedPage = computed(() => requestedPage(this.query()));

  /** The one page of schemas the URL asks for. */
  readonly results = rxResource({
    params: () => ({
      text: this.text(),
      sort: this.sort(),
      page: this.requestedPage(),
      pageSize: this.pageSize(),
    }),
    stream: ({ params }) =>
      fetchPageOrLast<MetadataSchemaPage>(
        (page) =>
          this.schemaService.list({
            text: params.text,
            sort: params.sort.sort,
            direction: params.sort.direction,
            page,
            pageSize: params.pageSize,
          }),
        params.page,
        params.pageSize,
      ),
  });

  /** How many schemas match, across all pages. */
  readonly total = computed(() => this.results.value()?.total ?? 0);

  /** The schemas of the current page, in the order the server listed them. */
  readonly schemas = computed(() => this.results.value()?.items ?? []);

  /** The page shown: the one asked for, or the last when that is past the end. */
  readonly page = computed(() => this.results.value()?.page ?? 1);

  /** The positions the current page covers, for "Showing 26 to 50 of 508". */
  readonly pageRange = computed(() => pageRange(this.page(), this.pageSize(), this.total()));

  /** The slice currently shown. */
  readonly paging = computed((): ListPaging => ({ page: this.page(), pageSize: this.pageSize() }));

  /**
   * The URL query for a view: whatever is off or at its default (no text, the usual order, the
   * first page, the usual size) is left out.
   */
  queryParams(
    text: string,
    sort: SchemaSortOption,
    paging: ListPaging,
  ): Record<string, string | undefined> {
    const trimmed = text.trim();
    return {
      [SCHEMA_SEARCH_QUERY_PARAM]: trimmed === '' ? undefined : trimmed,
      [SCHEMA_SORT_QUERY_PARAM]: sort.key === DEFAULT_SCHEMA_SORT.key ? undefined : sort.key,
      ...pagingQueryParams(paging),
    };
  }
}
