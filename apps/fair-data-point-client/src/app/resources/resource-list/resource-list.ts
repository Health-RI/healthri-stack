import { DatePipe } from '@angular/common';
import { Component, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { ResourceSearchService } from '../resource-search.service';

@Component({
  selector: 'fdp-resource-list',
  imports: [RouterLink, DatePipe, ErrorBanner],
  templateUrl: './resource-list.html',
  styleUrl: './resource-list.scss',
})
export class ResourceList {
  // Bound from the `:schemaId` route param via `withComponentInputBinding()` (see
  // app.config.ts) — same pattern as SchemaDetail's `id`.
  readonly schemaId = input.required<string>();

  private readonly resourceSearchService = inject(ResourceSearchService);

  protected readonly searchText = signal('');
  // Only set on an explicit "Search"/"Clear" action - matches `search-page`'s own explicit-submit
  // pattern (this app has no debounced-live-search anywhere), rather than refetching per
  // keystroke.
  protected readonly submittedSearch = signal('');

  protected readonly resources = rxResource({
    params: () => ({ schemaId: this.schemaId(), query: this.submittedSearch() }),
    stream: ({ params }) => this.resourceSearchService.listForSchema(params.schemaId, params.query),
  });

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
