import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  type FacetSearch,
  EMPTY_FACET_SEARCH,
  isFacetSearchEmpty,
} from '@health-ri/search-builder';
import { type CountNoun, FacetPanel, SearchSummary } from '@health-ri/search-builder-ui';
import { Select } from '@health-ri/ui';
import { ResourceSummaryTable } from '../../resources/resource-summary-table/resource-summary-table';
import { SchemaService } from '../../schemas/schema.service';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SearchBuilderService } from './search-builder.service';

const RESOURCES: CountNoun = { one: 'resource', other: 'resources' };

/**
 * The faceted search: a schema picker and the facet panel (`@health-ri/search-builder-ui`'s
 * `sb-facet-panel`) beside the resulting resource list. All state lives in the URL, read by the
 * injected `SearchBuilderService` (shared with `search-page`'s "Advanced" tab, which reads the
 * same instance for its generated-query preview); this component only turns a change into a
 * navigation.
 */
@Component({
  selector: 'fdp-search-builder',
  imports: [ErrorBanner, FacetPanel, ResourceSummaryTable, SearchSummary, Select],
  templateUrl: './search-builder.html',
  styleUrl: './search-builder.scss',
})
export class SearchBuilder {
  protected readonly service = inject(SearchBuilderService);
  protected readonly resources = RESOURCES;
  protected readonly isFacetSearchEmpty = isFacetSearchEmpty;

  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly schemas = rxResource({ stream: () => this.schemaService.list() });

  protected onSelectedSchemaIdsChange(event: Event): void {
    const { selectedOptions } = event.target as HTMLSelectElement;
    this.navigate(
      this.service.facetSearch(),
      Array.from(selectedOptions, (option) => option.value),
    );
  }

  protected onSearchChange(search: FacetSearch): void {
    this.navigate(search, this.service.selectedSchemaIds());
  }

  /** Clears the search, keeping the schemas it is scoped to. */
  protected clearAll(): void {
    this.onSearchChange(EMPTY_FACET_SEARCH);
  }

  private navigate(search: FacetSearch, schemaIds: readonly string[]): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.service.queryParams(search, schemaIds),
    });
  }
}
