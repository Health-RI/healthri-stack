import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Button, TextField } from '@health-ri/ui';
import { of } from 'rxjs';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SearchBuilder } from '../search-builder/search-builder';
import { SearchBuilderService } from '../search-builder/search-builder.service';
import { SearchService } from '../search.service';
import { parseSparqlResult } from '../sparql-result.model';

const DEFAULT_QUERY = 'SELECT * WHERE { ?subject ?predicate ?object } LIMIT 20';

type SearchTab = 'builder' | 'advanced';

/** A run of the query textarea's contents, submitted by clicking "Run query". */
interface Submission {
  query: string;
}

@Component({
  selector: 'fdp-search-page',
  imports: [ErrorBanner, SearchBuilder, Button, TextField],
  templateUrl: './search-page.html',
  styleUrl: './search-page.scss',
})
export class SearchPage {
  protected readonly activeTab = signal<SearchTab>('builder');

  // Shared with `fdp-search-builder` (same root-provided instance) so the Advanced tab's
  // generated-query preview and "Copy from builder" action reflect the builder's live state,
  // without threading it through `@Input`/`@Output` between the two tabs.
  protected readonly searchBuilderService = inject(SearchBuilderService);

  protected readonly queryText = signal(DEFAULT_QUERY);

  private readonly searchService = inject(SearchService);

  // A fresh object every submit (not just the query string) so re-running the exact same query
  // text still retriggers rxResource - its params tracking is reference equality on whatever
  // this returns, and an unchanged string wouldn't otherwise count as "a new request".
  private readonly submission = signal<Submission | null>(null);

  protected readonly rawResult = rxResource({
    params: () => this.submission(),
    stream: ({ params }) => (params === null ? of(null) : this.searchService.query(params.query)),
  });

  protected readonly parsed = computed(() => {
    const raw = this.rawResult.value();
    return raw === null || raw === undefined ? null : parseSparqlResult(raw);
  });

  protected selectTab(tab: SearchTab): void {
    this.activeTab.set(tab);
  }

  protected onQueryInput(event: Event): void {
    this.queryText.set((event.target as HTMLTextAreaElement).value);
  }

  protected runQuery(): void {
    this.submission.set({ query: this.queryText() });
  }

  /** Copies the builder's generated SPARQL into the Advanced tab, preferring the query it last actually ran. */
  protected copyFromBuilder(): void {
    const query =
      this.searchBuilderService.lastExecutedQuery() ?? this.searchBuilderService.previewQuery();
    this.queryText.set(query);
  }
}
