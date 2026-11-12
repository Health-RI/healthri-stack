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
  buildFacetExecutableQuery,
  buildFacetPreviewQuery,
  buildFacetValuesQuery,
  buildNumberBoundsQuery,
  buildUsedPredicatesQuery,
  facetSearchFromQueryParams,
  facetSearchToQueryParams,
  mergeFilterFields,
  parseFacetValues,
  parseNumberBounds,
  parseUsedPredicates,
} from '@health-ri/search-builder';
import type { FacetValueSource } from '@health-ri/search-builder-ui';
import { parsePropertyShapes } from '@health-ri/shacl-form';
import { type Observable, filter, forkJoin, map, of, startWith } from 'rxjs';
import {
  resourceGraphIri,
  resourceIdsFromGraphBindings,
} from '../../resources/resource-graph.util';
import type { ResourceSummary } from '../../resources/resource.model';
import { ResourceService } from '../../resources/resource.service';
import { SchemaService } from '../../schemas/schema.service';
import { SearchService } from '../search.service';

/** The URL query parameter holding each selected schema's id, next to the search's own. */
export const SCHEMA_QUERY_PARAM = 'schema';

/** The URL query parameter holding the resource type (an `rdf:type` IRI) a search is narrowed to. */
export const TYPE_QUERY_PARAM = 'type';

/** The URL query parameter that, when `true`, narrows a search to the signed-in user's own resources. */
export const MINE_QUERY_PARAM = 'mine';

/** The value of [`MINE_QUERY_PARAM`] that turns it on. */
const MINE_ON = 'true';

/** How many values a facet is offered at once; narrowing by text finds the rest. */
export const FACET_VALUES_LIMIT = 50;

/** Everything the catalogue is narrowed by, all of it kept in the URL. */
export interface CatalogueFilters {
  readonly search: FacetSearch;
  readonly schemaIds: readonly string[];
  readonly type: string | null;
  readonly mine: boolean;
}

interface SearchResult {
  summaries: ResourceSummary[];
  /** `null` while the search filters on nothing - the REST-scoped list is shown as-is, no SPARQL call made. */
  executedQuery: string | null;
}

/** Whether two values read from the URL are the same, so an unrelated navigation reruns nothing. */
const sameValue = <T>(a: T, b: T): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Owns the faceted search: which schema(s) it is scoped to, the search itself, the merged fields
 * it can filter on, what each facet offers, and the resulting resource list. Both the schemas and
 * the search live in the URL (read here, written by the page through `queryParams`), so a search
 * survives a reload and can be shared as a link.
 *
 * Scoping a search to one or more schemas is a two-step process (see the `resources.rs` server
 * comment on `ListQuery`): `results` first resolves the schema-scoped resource ids via the plain
 * REST `ResourceService.list`, then (only once the search filters on something) runs a generated
 * SPARQL query scoped to just those resources' graphs and intersects the two. A facet's values are
 * looked up across the same scoped resources.
 */
@Service()
export class SearchBuilderService implements FacetValueSource {
  private readonly schemaService = inject(SchemaService);
  private readonly resourceService = inject(ResourceService);
  private readonly searchService = inject(SearchService);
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
  readonly mineOnly = computed(() => this.query().get(MINE_QUERY_PARAM) === MINE_ON);

  readonly filters = computed((): CatalogueFilters => ({
    search: this.facetSearch(),
    schemaIds: this.selectedSchemaIds(),
    type: this.resourceType(),
    mine: this.mineOnly(),
  }));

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
    const used = this.usedPredicates.hasValue() ? this.usedPredicates.value() : null;
    return used === null
      ? this.declaredFields()
      : this.declaredFields().map((field) => ({ ...field, inUse: used.has(field.path) }));
  });

  readonly previewQuery = computed(() => {
    const labels = this.schemaLabels();
    const scopeLabel = labels.length === 0 ? 'no schema selected' : labels.join(', ');
    return buildFacetPreviewQuery(this.declaredFields(), this.facetSearch(), scopeLabel);
  });

  /**
   * The resources the server narrows by schema, text, type and ownership - everything except the
   * field facets, which need the generated SPARQL query (`results`, below, intersects the two).
   * Picking a facet value therefore doesn't re-hit `/api/resources`.
   */
  private readonly scopedResources = rxResource({
    params: () => ({
      schemaIds: this.selectedSchemaIds(),
      text: this.facetSearch().text,
      type: this.resourceType(),
      mine: this.mineOnly(),
    }),
    stream: ({ params }): Observable<ResourceSummary[]> =>
      this.resourceService.list({
        schemaIds: params.schemaIds,
        text: params.text,
        type: params.type ?? undefined,
        mine: params.mine,
      }),
  });

  /** The graphs of the schema-scoped resources: what a search and a facet's values range over. */
  private readonly scopedGraphIris = computed(() =>
    (this.scopedResources.value() ?? []).map((summary) => resourceGraphIri(summary.id)),
  );

  /** Which properties the schema-scoped resources have values for, so the panel can rank by it. */
  private readonly usedPredicates = rxResource({
    params: () => ({ graphIris: this.scopedGraphIris() }),
    stream: ({ params }): Observable<Set<string>> =>
      params.graphIris.length === 0
        ? of(new Set<string>())
        : this.searchService
            .query(buildUsedPredicatesQuery(params.graphIris))
            .pipe(map(parseUsedPredicates)),
  });

  readonly results = rxResource({
    params: () => {
      const summaries = this.scopedResources.value();
      return summaries === undefined
        ? null
        : { summaries, search: this.facetSearch(), fields: this.declaredFields() };
    },
    stream: ({ params }): Observable<SearchResult> => {
      if (params === null) {
        return of({ summaries: [], executedQuery: null });
      }
      const graphIris = params.summaries.map((summary) => resourceGraphIri(summary.id));
      // The text was already applied by the server (`scopedResources`), which also reports where
      // it matched; only the field selections are left for SPARQL.
      const query = buildFacetExecutableQuery(graphIris, params.fields, {
        ...params.search,
        text: '',
      });
      if (query === null) {
        return of({ summaries: params.summaries, executedQuery: null });
      }
      return this.searchService.query(query).pipe(
        map((raw) => {
          const matchingIds = resourceIdsFromGraphBindings(raw);
          return {
            summaries: params.summaries.filter((summary) => matchingIds.has(summary.id)),
            executedQuery: query,
          };
        }),
      );
    },
  });

  readonly lastExecutedQuery = computed(() => this.results.value()?.executedQuery ?? null);

  /** The URL query `filters` are kept in; a filter that is off is left out entirely. */
  queryParams(filters: CatalogueFilters): FacetQueryParams {
    return {
      ...facetSearchToQueryParams(filters.search),
      [SCHEMA_QUERY_PARAM]: filters.schemaIds.length === 0 ? undefined : [...filters.schemaIds],
      [TYPE_QUERY_PARAM]: filters.type ?? undefined,
      [MINE_QUERY_PARAM]: filters.mine ? MINE_ON : undefined,
    };
  }

  /** The values `field` has across the schema-scoped resources (see `FacetValueSource`). */
  values(field: FilterField, contains: string): Observable<FacetValues> {
    const graphIris = this.scopedGraphIris();
    if (graphIris.length === 0) {
      return of({ values: [], complete: true });
    }
    return this.searchService
      .query(buildFacetValuesQuery(field.path, contains, graphIris, FACET_VALUES_LIMIT))
      .pipe(map((raw) => parseFacetValues(raw, FACET_VALUES_LIMIT)));
  }

  /** The smallest and largest number `field` has across the schema-scoped resources. */
  bounds(field: FilterField): Observable<NumberBounds | null> {
    const graphIris = this.scopedGraphIris();
    if (graphIris.length === 0) {
      return of(null);
    }
    return this.searchService
      .query(buildNumberBoundsQuery(field.path, graphIris))
      .pipe(map(parseNumberBounds));
  }
}
