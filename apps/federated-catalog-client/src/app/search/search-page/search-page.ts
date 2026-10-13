import { Component, computed, inject, linkedSignal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  EMPTY_FACET_SEARCH,
  type FacetSearch,
  facetSearchFromQueryParams,
  facetSearchToQueryParams,
  isFacetSearchEmpty,
} from '@health-ri/search-builder';
import { type CountNoun, FacetPanel, SearchSummary } from '@health-ri/search-builder-ui';
import { Checkbox } from '@health-ri/ui';
import { map } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error.model';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { CatalogSearchService } from '../catalog-search.service';
import { FacetValuesService } from '../facet-values.service';
import { SearchFieldsService } from '../search-fields.service';
import { SourceStatusList } from '../source-status-list/source-status-list';

const RESOURCES: CountNoun = { one: 'resource', other: 'resources' };

/**
 * Searches every connected source at once: a facet panel over the fields the sources declare, the
 * resources found with where each was found, and how every source fared. The search lives in the
 * URL, so it survives a reload and can be shared as a link; every change to it runs it again.
 */
@Component({
  selector: 'fc-search-page',
  imports: [Checkbox, ErrorBanner, FacetPanel, SearchSummary, SourceStatusList],
  templateUrl: './search-page.html',
  styleUrl: './search-page.scss',
})
export class SearchPage {
  private readonly fieldsService = inject(SearchFieldsService);
  private readonly searchService = inject(CatalogSearchService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly facetValues = inject(FacetValuesService);
  protected readonly resources = RESOURCES;

  protected readonly fields = rxResource({ stream: () => this.fieldsService.load() });

  protected readonly facetSearch = toSignal(
    this.route.queryParamMap.pipe(map(facetSearchFromQueryParams)),
    { initialValue: EMPTY_FACET_SEARCH },
  );
  protected readonly isFiltered = computed(() => !isFacetSearchEmpty(this.facetSearch()));

  protected readonly results = rxResource({
    params: () => {
      const available = this.fields.hasValue() ? this.fields.value() : undefined;
      return available === undefined
        ? undefined
        : this.searchService.requestFor(this.facetSearch(), available.fields);
    },
    stream: ({ params }) => this.searchService.search(params),
  });

  /** FAIR Data Points whose results are hidden, by base URL; every new search shows them all. */
  protected readonly hiddenOrigins = linkedSignal<FacetSearch, ReadonlySet<string>>({
    source: this.facetSearch,
    computation: () => new Set(),
  });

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

  protected onSearchChange(search: FacetSearch): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: facetSearchToQueryParams(search),
    });
  }

  protected clearAll(): void {
    this.onSearchChange(EMPTY_FACET_SEARCH);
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
