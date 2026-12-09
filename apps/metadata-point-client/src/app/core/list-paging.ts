import type { ParamMap } from '@angular/router';
import { type PaginationLabels, pageCount } from '@health-ri/ui';
import { type Observable, of, switchMap } from 'rxjs';

/** The URL query parameter holding the page shown, counting from 1. */
export const PAGE_QUERY_PARAM = 'page';

/** The URL query parameter holding how many items a page holds. */
export const PAGE_SIZE_QUERY_PARAM = 'per_page';

/** How many items a page holds unless the URL says otherwise. */
export const DEFAULT_PAGE_SIZE = 25;

/** The page sizes on offer. A size not in this list (from a hand-edited URL) is ignored. */
export const PAGE_SIZES: readonly number[] = [10, DEFAULT_PAGE_SIZE, 50, 100];

/** The first page. */
export const FIRST_PAGE = 1;

/** What every paged list's `Pagination` says. */
export const PAGINATION_LABELS: PaginationLabels = {
  previous: 'Previous',
  next: 'Next',
  page: 'Page',
};

/** Which slice of a list is shown. */
export interface ListPaging {
  page: number;
  pageSize: number;
}

/**
 * The page a URL asks for; whether it exists is for the list to settle once the total is known.
 * Anything that is not a whole number from 1 up is the first page, never an error.
 */
export function requestedPage(query: ParamMap): number {
  const page = Number(query.get(PAGE_QUERY_PARAM) ?? FIRST_PAGE);
  return Number.isInteger(page) && page >= FIRST_PAGE ? page : FIRST_PAGE;
}

/** How many items a page holds: the URL's choice if it is one on offer, else the default. */
export function requestedPageSize(query: ParamMap): number {
  const size = Number(query.get(PAGE_SIZE_QUERY_PARAM));
  return PAGE_SIZES.includes(size) ? size : DEFAULT_PAGE_SIZE;
}

/** The URL query a `paging` is kept in, leaving out the first page and the usual size. */
export function pagingQueryParams(paging: ListPaging): Record<string, string | undefined> {
  return {
    [PAGE_QUERY_PARAM]: paging.page === FIRST_PAGE ? undefined : String(paging.page),
    [PAGE_SIZE_QUERY_PARAM]:
      paging.pageSize === DEFAULT_PAGE_SIZE ? undefined : String(paging.pageSize),
  };
}

/**
 * Fetches `page` of a paged list, or the last page when `page` is past the end (a stale link, or
 * a filter that shrank the list), so the person sees the end of the list rather than nothing.
 */
export function fetchPageOrLast<T extends { items: readonly unknown[]; total: number }>(
  fetchPage: (page: number) => Observable<T>,
  page: number,
  pageSize: number,
): Observable<T> {
  return fetchPage(page).pipe(
    switchMap((result) =>
      result.items.length === 0 && result.total > 0
        ? fetchPage(pageCount(result.total, pageSize))
        : of(result),
    ),
  );
}
