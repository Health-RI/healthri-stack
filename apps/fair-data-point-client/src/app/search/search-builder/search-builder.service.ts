import { Service, computed, inject } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, type ParamMap, Router } from '@angular/router';
import {
  type FacetQueryParams,
  type FacetSearch,
  type FacetValues,
  type FilterField,
  type NumberBounds,
  type SchemaPropertyShapes,
  buildFacetPreviewQuery,
  facetSearchFromQueryParams,
  facetSearchToQueryParams,
  mergeFilterFields,
} from '@health-ri/search-builder';
import type { FacetValueSource } from '@health-ri/search-builder-ui';
import { parsePropertyShapes } from '@health-ri/shacl-form';
import { pageCount, pageRange } from '@health-ri/ui';
import { type Observable, filter, forkJoin, map, of, startWith, switchMap } from 'rxjs';
import {
  type CatalogueSortOption,
  DEFAULT_CATALOGUE_SORT,
  catalogueSortFromKey,
} from '../../catalogue/catalogue-sort';
import type { ResourcePage } from '../../resources/resource.model';
import { type ResourceScope, ResourceService } from '../../resources/resource.service';
import { SchemaService } from '../../schemas/schema.service';

/** The URL query parameter holding each selected schema's id, next to the search's own. */
export const SCHEMA_QUERY_PARAM = 'schema';

/** The URL query parameter holding the resource type (an `rdf:type` IRI) a search is narrowed to. */
export const TYPE_QUERY_PARAM = 'type';

/** The URL query parameter that, when `true`, narrows a search to the signed-in user's own resources. */
export const MINE_QUERY_PARAM = 'mine';

/** The URL query parameter that, when `true`, narrows a search to resources with no schema. */
export const NO_SCHEMA_QUERY_PARAM = 'no_schema';

/** The URL query parameter holding the day (`YYYY-MM-DD`) a search is narrowed to resources last updated before. */
export const UPDATED_BEFORE_QUERY_PARAM = 'updated_before';

/** The URL query parameter holding the key of the ordering (see `CATALOGUE_SORT_OPTIONS`). */
export const SORT_QUERY_PARAM = 'sort';

/** The URL query parameter holding the page of results shown, counting from 1. */
export const PAGE_QUERY_PARAM = 'page';

/** The URL query parameter holding how many results a page holds. */
export const PAGE_SIZE_QUERY_PARAM = 'per_page';

/** The value of [`MINE_QUERY_PARAM`] and [`NO_SCHEMA_QUERY_PARAM`] that turns them on. */
const FLAG_ON = 'true';

/** How many results a page holds unless the URL says otherwise. */
export const DEFAULT_PAGE_SIZE = 25;

/** The page sizes on offer. A size not in this list (from a hand-edited URL) is ignored. */
export const PAGE_SIZES: readonly number[] = [10, DEFAULT_PAGE_SIZE, 50, 100];

/** A day as a date input and the server write it. */
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** Everything the catalogue is narrowed by, all of it kept in the URL. */
export interface CatalogueFilters {
  readonly search: FacetSearch;
  readonly schemaIds: readonly string[];
  readonly type: string | null;
  readonly mine: boolean;
  /** Only resources with no schema: it replaces `schemaIds`, which would match none of them. */
  readonly noSchema: boolean;
  /** A day (`YYYY-MM-DD`): only resources last updated before it. */
  readonly updatedBefore: string | null;
  readonly sort: CatalogueSortOption;
}

/** Which slice of the results is shown. */
export interface CataloguePaging {
  /** Counting from 1. */
  readonly page: number;
  readonly pageSize: number;
}

/** Whether two values read from the URL are the same, so an unrelated navigation reruns nothing. */
const sameValue = <T>(a: T, b: T): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Owns the faceted search: which schema(s) it is scoped to, the search itself, the merged fields
 * it can filter on, what each facet offers, and the one page of resources it shows. Everything the
 * reader chooses - the schemas, the search, the order, the page - lives in the URL (read here,
 * written by the page through `queryParams`), so a view survives a reload and can be shared as a
 * link.
 *
 * The server does the work: it applies every filter (the field filters too), orders the result and
 * cuts the page, so this service only ever holds one page and the total. A facet's values come from
 * the resources the same scope draws on.
 */
@Service()
export class SearchBuilderService implements FacetValueSource {
  private readonly schemaService = inject(SchemaService);
  private readonly resourceService = inject(ResourceService);
  private readonly router = inject(Router);

  /** The current URL's query parameters, updated after every navigation. */
  private readonly query = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      map((): ParamMap => this.router.routerState.snapshot.root.queryParamMap),
    ),
    { requireSync: true },
  );

  readonly selectedSchemaIds = computed(() => this.query().getAll(SCHEMA_QUERY_PARAM), {
    equal: sameValue,
  });
  readonly facetSearch = computed(() => facetSearchFromQueryParams(this.query()), {
    equal: sameValue,
  });
  readonly resourceType = computed(() => this.query().get(TYPE_QUERY_PARAM));
  readonly mineOnly = computed(() => this.query().get(MINE_QUERY_PARAM) === FLAG_ON);
  readonly noSchemaOnly = computed(() => this.query().get(NO_SCHEMA_QUERY_PARAM) === FLAG_ON);
  readonly updatedBefore = computed(() => {
    const day = this.query().get(UPDATED_BEFORE_QUERY_PARAM);
    return day !== null && DAY.test(day) ? day : null;
  });
  readonly sort = computed(() => catalogueSortFromKey(this.query().get(SORT_QUERY_PARAM)));

  readonly filters = computed((): CatalogueFilters => ({
    search: this.facetSearch(),
    schemaIds: this.selectedSchemaIds(),
    type: this.resourceType(),
    mine: this.mineOnly(),
    noSchema: this.noSchemaOnly(),
    updatedBefore: this.updatedBefore(),
    sort: this.sort(),
  }));

  /** How many results a page holds: the URL's choice if it is one on offer, else the default. */
  readonly pageSize = computed(() => {
    const size = Number(this.query().get(PAGE_SIZE_QUERY_PARAM));
    return PAGE_SIZES.includes(size) ? size : DEFAULT_PAGE_SIZE;
  });

  /** The page the URL asks for; whether it exists is for `page` to settle, once the total is known. */
  private readonly requestedPage = computed(() => {
    const page = Number(this.query().get(PAGE_QUERY_PARAM) ?? 1);
    return Number.isInteger(page) && page >= 1 ? page : 1;
  });

  /** Every resource type in use, for the type filter to offer - independent of the other filters. */
  readonly resourceTypes = rxResource({ stream: () => this.resourceService.listTypes() });

  private readonly schemaShapes = rxResource({
    params: () => ({ schemaIds: this.selectedSchemaIds() }),
    stream: ({ params }): Observable<SchemaPropertyShapes[]> => {
      if (params.schemaIds.length === 0) {
        return of([]);
      }
      return forkJoin(
        params.schemaIds.map((schemaId) =>
          forkJoin({
            summary: this.schemaService.get(schemaId),
            shacl: this.schemaService.getEffectiveShaclDocument(schemaId),
          }).pipe(
            map(({ summary, shacl }): SchemaPropertyShapes => ({
              schemaId,
              schemaLabel: summary.label,
              shapes: parsePropertyShapes(shacl, summary.target_classes),
            })),
          ),
        ),
      );
    },
  });

  readonly schemaLabels = computed(() =>
    (this.schemaShapes.value() ?? []).map((s) => s.schemaLabel),
  );

  /** The fields the selected schemas declare: all a search needs to compile. */
  private readonly declaredFields = computed((): FilterField[] =>
    mergeFilterFields(this.schemaShapes.value() ?? []),
  );

  /**
   * The same fields, each marked in use once that is known, for the panel to rank by. Kept apart
   * from `declaredFields` so learning which are in use doesn't run the search again.
   */
  readonly fields = computed((): FilterField[] => {
    const used = this.usedFields.hasValue() ? this.usedFields.value() : null;
    return used === null
      ? this.declaredFields()
      : this.declaredFields().map((field) => ({ ...field, inUse: used.has(field.path) }));
  });

  readonly previewQuery = computed(() => {
    const labels = this.schemaLabels();
    const scopeLabel = labels.length === 0 ? 'no schema selected' : labels.join(', ');
    return buildFacetPreviewQuery(this.declaredFields(), this.facetSearch(), scopeLabel);
  });

  /** What narrows the resources a list, or a facet's values, are drawn from: every filter but the field filters. */
  private readonly scope = computed(
    (): ResourceScope => ({
      // "No schema" and a list of schemas exclude each other; the page never sets both, but a
      // hand-edited URL could, and the server refuses the pair.
      schemaIds: this.noSchemaOnly() ? [] : this.selectedSchemaIds(),
      text: this.facetSearch().text,
      type: this.resourceType() ?? undefined,
      mine: this.mineOnly(),
      noSchema: this.noSchemaOnly(),
      updatedBefore: this.updatedBefore() ?? undefined,
    }),
    { equal: sameValue },
  );

  /** The one page of resources the URL asks for, narrowed and ordered by the server. */
  readonly results = rxResource({
    params: () => ({
      scope: this.scope(),
      search: this.facetSearch(),
      sort: this.sort(),
      page: this.requestedPage(),
      pageSize: this.pageSize(),
    }),
    stream: ({ params }): Observable<ResourcePage> => {
      const fetchPage = (page: number): Observable<ResourcePage> =>
        this.resourceService.list(params.scope, params.search, {
          page,
          pageSize: params.pageSize,
          sort: params.sort.sort,
          direction: params.sort.direction,
        });
      return fetchPage(params.page).pipe(
        // A page past the end (a stale link, or a filter that shrank the list) shows the last one.
        switchMap((result) =>
          result.items.length === 0 && result.total > 0
            ? fetchPage(pageCount(result.total, params.pageSize))
            : of(result),
        ),
      );
    },
  });

  /** Which properties the resources the scope draws on have values for, so the panel can rank by it. */
  private readonly usedFields = rxResource({
    params: () => ({ scope: this.scope() }),
    stream: ({ params }): Observable<Set<string>> =>
      this.resourceService.usedFields(params.scope).pipe(map((paths) => new Set(paths))),
  });

  /** How many resources match every filter, across all pages. */
  readonly total = computed(() => this.results.value()?.total ?? 0);

  /** The resources of the current page, in the order the server listed them. */
  readonly pageResources = computed(() => this.results.value()?.items ?? []);

  /** The page shown: the one asked for, or the last when that is past the end. */
  readonly page = computed(() => this.results.value()?.page ?? 1);

  /** The positions the current page covers, for "Showing 26 to 50 of 508". */
  readonly pageRange = computed(() => pageRange(this.page(), this.pageSize(), this.total()));

  /** The slice currently shown, for building the URL of a change that keeps it (or moves it). */
  readonly paging = computed((): CataloguePaging => ({
    page: this.page(),
    pageSize: this.pageSize(),
  }));

  /**
   * The URL query `filters` are kept in, with the `paging` they are viewed at; whatever is off or
   * at its default (no filter, the first page, the usual page size, the usual order) is left out.
   */
  queryParams(filters: CatalogueFilters, paging: CataloguePaging): FacetQueryParams {
    return {
      ...facetSearchToQueryParams(filters.search),
      [SCHEMA_QUERY_PARAM]: filters.schemaIds.length === 0 ? undefined : [...filters.schemaIds],
      [TYPE_QUERY_PARAM]: filters.type ?? undefined,
      [MINE_QUERY_PARAM]: filters.mine ? FLAG_ON : undefined,
      [NO_SCHEMA_QUERY_PARAM]: filters.noSchema ? FLAG_ON : undefined,
      [UPDATED_BEFORE_QUERY_PARAM]: filters.updatedBefore ?? undefined,
      [SORT_QUERY_PARAM]:
        filters.sort.key === DEFAULT_CATALOGUE_SORT.key ? undefined : filters.sort.key,
      [PAGE_QUERY_PARAM]: paging.page === 1 ? undefined : String(paging.page),
      [PAGE_SIZE_QUERY_PARAM]:
        paging.pageSize === DEFAULT_PAGE_SIZE ? undefined : String(paging.pageSize),
    };
  }

  /** The values `field` has across the resources the scope draws on (see `FacetValueSource`). */
  values(field: FilterField, contains: string): Observable<FacetValues> {
    return this.resourceService.facetValues(field.path, contains, this.scope());
  }

  /** The smallest and largest number `field` has across the resources the scope draws on. */
  bounds(field: FilterField): Observable<NumberBounds | null> {
    return this.resourceService.facetBounds(field.path, this.scope());
  }
}
