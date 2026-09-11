import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { SearchService } from '../search.service';
import { parseSparqlResult } from '../sparql-result.model';

const DEFAULT_QUERY = 'SELECT * WHERE { ?subject ?predicate ?object } LIMIT 20';

/** A run of the query textarea's contents, submitted by clicking "Run query". */
interface Submission {
  query: string;
}

@Component({
  selector: 'fdp-search-page',
  imports: [ErrorBanner],
  templateUrl: './search-page.html',
  styleUrl: './search-page.scss',
})
export class SearchPage {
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

  protected onQueryInput(event: Event): void {
    this.queryText.set((event.target as HTMLTextAreaElement).value);
  }

  protected runQuery(): void {
    this.submission.set({ query: this.queryText() });
  }
}
