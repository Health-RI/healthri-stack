import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FilterRowsEditor, FilterRowsState, type RowPatch } from '@health-ri/search-builder-ui';
import { Checkbox } from '@health-ri/ui';
import { of } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error.model';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import type { SearchFilter } from '../catalog-search.model';
import { CatalogSearchService } from '../catalog-search.service';
import { SearchFieldsService } from '../search-fields.service';
import { SourceStatusList } from '../source-status-list/source-status-list';

/** A search as submitted: a fresh object each time, so running the same search again reruns it. */
interface Submission {
  filters: SearchFilter[];
}

/**
 * Searches every connected source at once: filter rows over the fields the sources declare, the
 * resources found with where each was found, and how every source fared.
 */
@Component({
  selector: 'fc-search-page',
  imports: [Checkbox, ErrorBanner, FilterRowsEditor, SourceStatusList],
  templateUrl: './search-page.html',
  styleUrl: './search-page.scss',
})
export class SearchPage {
  private readonly fieldsService = inject(SearchFieldsService);
  private readonly searchService = inject(CatalogSearchService);

  protected readonly fields = rxResource({ stream: () => this.fieldsService.load() });
  protected readonly filters = new FilterRowsState();

  private readonly submission = signal<Submission | null>(null);

  protected readonly results = rxResource({
    params: () => this.submission() ?? undefined,
    stream: ({ params }) => this.searchService.search(params.filters),
  });

  /** FAIR Data Points whose results are hidden, by base URL. */
  protected readonly hiddenOrigins = signal<ReadonlySet<string>>(new Set());

  protected readonly origins = computed(() =>
    this.searchService.origins(this.results.value()?.results ?? []),
  );
  protected readonly visibleResults = computed(() =>
    this.searchService.visible(this.results.value()?.results ?? [], this.hiddenOrigins()),
  );
  protected readonly unanswered = computed(() =>
    this.searchService.unanswered(this.results.value()?.sources ?? []),
  );
  protected readonly searchError = computed(() =>
    apiErrorMessage(this.results.error(), 'Unable to run this search.'),
  );

  // Existing values aren't offered as suggestions: the catalog has no way yet to list the values a
  // field takes across its sources.
  protected readonly noSuggestions = () => of<string[]>([]);

  protected onRowChanged({ id, patch }: RowPatch): void {
    this.filters.updateRow(id, patch);
  }

  protected search(): void {
    this.hiddenOrigins.set(new Set());
    this.submission.set({ filters: this.searchService.filtersFrom(this.filters.rows()) });
  }

  protected clear(): void {
    this.filters.clear();
    this.submission.set(null);
  }

  protected toggleOrigin(baseUrl: string): void {
    this.hiddenOrigins.update((hidden) => {
      const next = new Set(hidden);
      if (!next.delete(baseUrl)) {
        next.add(baseUrl);
      }
      return next;
    });
  }
}
