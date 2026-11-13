import { Component, computed, input, output } from '@angular/core';
import { type PageItem, clampPage, pageCount, visiblePages } from './paging';

/** The words the pagination speaks; the app's to word, as with `Stepper`'s `stateLabels`. */
export interface PaginationLabels {
  readonly previous: string;
  readonly next: string;
  /** Said before a page number, e.g. "Page" gives "Page 3" for a screen reader. */
  readonly page: string;
}

/**
 * The buttons that move between the pages of a long list: previous, the page numbers (the first,
 * the last and the neighbours of the current one, with a gap between), and next. Purely
 * presentational: it renders the position it is given and emits `pageChange` with the page asked
 * for; where that page is kept (the URL, a signal) and what is shown on it are the consumer's.
 *
 * Renders nothing when everything fits on one page. The current page is announced with
 * `aria-current="page"`, so it never rests on color alone.
 */
@Component({
  selector: 'ui-pagination',
  templateUrl: './pagination.html',
  styleUrl: './pagination.scss',
})
export class Pagination {
  /** The accessible name of the navigation landmark, e.g. "Pages of resources". */
  readonly ariaLabel = input.required<string>();
  readonly labels = input.required<PaginationLabels>();
  /** The current page, counting from 1. */
  readonly page = input.required<number>();
  readonly pageSize = input.required<number>();
  /** How many items there are in all, across every page. */
  readonly total = input.required<number>();

  readonly pageChange = output<number>();

  protected readonly count = computed(() => pageCount(this.total(), this.pageSize()));
  protected readonly current = computed(() => clampPage(this.page(), this.count()));
  protected readonly items = computed((): PageItem[] => visiblePages(this.current(), this.count()));

  protected select(page: number): void {
    if (page !== this.current()) {
      this.pageChange.emit(page);
    }
  }
}
