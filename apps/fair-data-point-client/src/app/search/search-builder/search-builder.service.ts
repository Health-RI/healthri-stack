import { Service, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import {
  type FilterField,
  type FilterRow,
  type SchemaPropertyShapes,
  buildExecutableQuery,
  buildPreviewQuery,
  buildValueSuggestionQuery,
  createEmptyFilterRow,
  mergeFilterFields,
  parseValueSuggestions,
} from '@health-ri/search-builder';
import { parsePropertyShapes } from '@health-ri/shacl-form';
import { forkJoin, map, of, type Observable } from 'rxjs';
import { resourceGraphIri, resourceIdsFromGraphBindings } from '../../resources/resource-graph.util';
import type { ResourceSummary } from '../../resources/resource.model';
import { ResourceService } from '../../resources/resource.service';
import { SchemaService } from '../../schemas/schema.service';
import { SearchService } from '../search.service';

interface SearchResult {
  summaries: ResourceSummary[];
  /** `null` while no filter row is complete yet — the REST-scoped list is shown as-is, no SPARQL call made. */
  executedQuery: string | null;
  /** The resource graphs the schema-scoping REST call resolved to, kept for `suggestValues`. */
  graphIris: string[];
}

/**
 * Owns the search builder's state: which schema(s) are selected, the current filter rows, the
 * merged field list they can filter on, and the resulting resource list. Scoping a search to one
 * or more schemas is a two-step process — see this package's README / the `resources.rs` server
 * comment on `ListQuery` — so `results` first resolves the schema-scoped resource ids via the
 * plain REST `ResourceService.list`, then (only once a row is actually complete) runs a generated
 * SPARQL query scoped to just those resources' graphs and intersects the two.
 */
@Service()
export class SearchBuilderService {
  private readonly schemaService = inject(SchemaService);
  private readonly resourceService = inject(ResourceService);
  private readonly searchService = inject(SearchService);

  readonly selectedSchemaIds = signal<string[]>([]);
  readonly rows = signal<FilterRow[]>([createEmptyFilterRow()]);
  // Only what `search()` last submitted actually narrows `results` — matches this app's explicit-
  // submit convention (`resource-list.ts`/`search-page.ts`'s own "no live/debounced search"
  // rows), so typing into a filter's value doesn't re-run a SPARQL query per keystroke.
  private readonly submittedRows = signal<FilterRow[]>([]);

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
            map(
              ({ summary, shacl }): SchemaPropertyShapes => ({
                schemaId,
                schemaLabel: summary.label,
                shapes: parsePropertyShapes(shacl, summary.target_classes),
              }),
            ),
          ),
        ),
      );
    },
  });

  readonly schemaLabels = computed(() => (this.schemaShapes.value() ?? []).map((s) => s.schemaLabel));

  readonly fields = computed((): FilterField[] => mergeFilterFields(this.schemaShapes.value() ?? []));

  readonly previewQuery = computed(() => {
    const labels = this.schemaLabels();
    const scopeLabel = labels.length === 0 ? 'no schema selected' : labels.join(', ');
    return buildPreviewQuery(this.fields(), this.rows(), scopeLabel);
  });

  /**
   * The schema-scoped resource list — refetched only when `selectedSchemaIds` changes, not on
   * every filter-row edit (that's `results`' job, below, kept as a separate resource precisely so
   * typing into a filter value doesn't needlessly re-hit `/api/resources` on every keystroke).
   */
  private readonly scopedResources = rxResource({
    params: () => ({ schemaIds: this.selectedSchemaIds() }),
    stream: ({ params }): Observable<ResourceSummary[]> =>
      this.resourceService.list(params.schemaIds.length === 0 ? undefined : params.schemaIds),
  });

  readonly results = rxResource({
    params: () => {
      const summaries = this.scopedResources.value();
      return summaries === undefined
        ? null
        : { summaries, rows: this.submittedRows(), fields: this.fields() };
    },
    stream: ({ params }): Observable<SearchResult> => {
      if (params === null) {
        return of({ summaries: [], executedQuery: null, graphIris: [] });
      }
      const graphIris = params.summaries.map((summary) => resourceGraphIri(summary.id));
      const query = buildExecutableQuery(graphIris, params.fields, params.rows);
      if (query === null) {
        return of({ summaries: params.summaries, executedQuery: null, graphIris });
      }
      return this.searchService.query(query).pipe(
        map((raw) => {
          const matchingIds = resourceIdsFromGraphBindings(raw);
          return {
            summaries: params.summaries.filter((summary) => matchingIds.has(summary.id)),
            executedQuery: query,
            graphIris,
          };
        }),
      );
    },
  });

  readonly lastExecutedQuery = computed(() => this.results.value()?.executedQuery ?? null);

  setSelectedSchemaIds(schemaIds: string[]): void {
    this.selectedSchemaIds.set(schemaIds);
  }

  addRow(): void {
    this.rows.update((rows) => [...rows, createEmptyFilterRow()]);
  }

  removeRow(id: string): void {
    this.rows.update((rows) => {
      const next = rows.filter((row) => row.id !== id);
      return next.length > 0 ? next : [createEmptyFilterRow()];
    });
  }

  updateRow(id: string, patch: Partial<FilterRow>): void {
    this.rows.update((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  /** Narrows `results` to the current filter rows — the explicit action `previewQuery` only previews. */
  search(): void {
    this.submittedRows.set(this.rows());
  }

  /** Resets both the editable rows and whatever was last submitted, back to the unfiltered list. */
  clearFilters(): void {
    this.rows.set([createEmptyFilterRow()]);
    this.submittedRows.set([]);
  }

  /**
   * Real existing values for `fieldPath` (optionally narrowed to those containing `prefix`)
   * across the currently schema-scoped resources — powers a value-input autocomplete so the user
   * picks among values that actually exist instead of guessing an exact match blind. Empty until
   * `results` has resolved at least once.
   */
  suggestValues(fieldPath: string, prefix: string): Observable<string[]> {
    const graphIris = this.results.value()?.graphIris ?? [];
    if (graphIris.length === 0) {
      return of([]);
    }
    return this.searchService
      .query(buildValueSuggestionQuery(fieldPath, prefix, graphIris))
      .pipe(map(parseValueSuggestions));
  }
}
