import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner, Button, TextField } from '@health-ri/ui';
import { of } from 'rxjs';
import { SearchBuilderService } from '../search-builder/search-builder.service';
import { SearchService } from '../search.service';
import { parseSparqlResult } from '../sparql-result.model';

const DEFAULT_QUERY = 'SELECT * WHERE { ?subject ?predicate ?object } LIMIT 20';

/** A run of the query textarea's contents, submitted by clicking "Run query". */
interface Submission {
  query: string;
}

/**
 * Free-form SPARQL over the published resources, for what the catalogue's filters cannot say. The
 * catalogue links here with its filters in the URL, which the shared `SearchBuilderService` reads,
 * so "Copy from catalogue" starts from the search the user was just looking at.
 */
@Component({
  selector: 'fdp-sparql-page',
  imports: [Banner, Button, RouterLink, TextField],
  templateUrl: './sparql-page.html',
  styleUrl: './sparql-page.scss',
})
export class SparqlPage {
  // The same root-provided instance the catalogue uses, so the generated-query preview and
  // "Copy from catalogue" action reflect its live filters.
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

  protected onQueryInput(event: Event): void {
    this.queryText.set((event.target as HTMLTextAreaElement).value);
  }

  protected runQuery(): void {
    this.submission.set({ query: this.queryText() });
  }

  /**
   * Copies the SPARQL the catalogue's field filters amount to into the editor. The server runs the
   * catalogue's filters itself, so this is the equivalent query to start from, not one the browser
   * sent.
   */
  protected copyFromCatalogue(): void {
    this.queryText.set(this.searchBuilderService.previewQuery());
  }
}
