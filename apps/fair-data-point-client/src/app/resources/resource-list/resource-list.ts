import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Button, TextField } from '@health-ri/ui';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceSearchService } from '../resource-search.service';
import { ResourceSummaryTable } from '../resource-summary-table/resource-summary-table';

@Component({
  selector: 'fdp-resource-list',
  imports: [RouterLink, ErrorBanner, ResourceSummaryTable, Button, TextField],
  templateUrl: './resource-list.html',
  styleUrl: './resource-list.scss',
})
export class ResourceList {
  // Bound from the `:schemaId` route param via `withComponentInputBinding()` (see
  // app.config.ts) — present on the schema-scoped route, absent on the top-level `/resources`
  // route, in which case this lists (and lets the user submit) resources across every schema.
  readonly schemaId = input<string>();

  private readonly resourceSearchService = inject(ResourceSearchService);

  protected readonly searchText = signal('');
  // Only set on an explicit "Search"/"Clear" action - matches `search-page`'s own explicit-submit
  // pattern (this app has no debounced-live-search anywhere), rather than refetching per
  // keystroke.
  protected readonly submittedSearch = signal('');

  protected readonly resources = rxResource({
    params: () => ({ schemaId: this.schemaId(), query: this.submittedSearch() }),
    stream: ({ params }) => this.resourceSearchService.list(params.schemaId, params.query),
  });

  /** The "submit new resource" link target — schema-scoped when browsing one schema's resources. */
  protected readonly createLink = computed(() => {
    const schemaId = this.schemaId();
    return schemaId === undefined
      ? ['/resources', 'create']
      : ['/schemas', schemaId, 'resources', 'create'];
  });

  /** A given resource's detail link target, consistent with `createLink`'s scoping. */
  protected resourceLink(resourceId: string): (string | undefined)[] {
    const schemaId = this.schemaId();
    return schemaId === undefined
      ? ['/resources', resourceId]
      : ['/schemas', schemaId, 'resources', resourceId];
  }

  /** Bound once so `fdp-resource-summary-table` gets a stable function reference. */
  protected readonly resourceLinkFn = (resourceId: string): (string | undefined)[] =>
    this.resourceLink(resourceId);

  protected onSearchTextInput(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
  }

  protected search(): void {
    this.submittedSearch.set(this.searchText());
  }

  protected clearSearch(): void {
    this.searchText.set('');
    this.submittedSearch.set('');
  }
}
