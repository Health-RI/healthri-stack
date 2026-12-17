import type { PaginationLabels } from '@health-ri/ui';

/** The first page; pages count from 1. */
export const FIRST_CHANGES_PAGE = 1;

/** How many changes a page holds unless the URL says otherwise (the server's own default). */
export const DEFAULT_CHANGES_PAGE_SIZE = 20;

/**
 * The page sizes on offer, the server's largest last (`MAX_CHANGES_PAGE_SIZE`); one that is not
 * in the list (from a hand-edited URL) is ignored.
 */
export const CHANGES_PAGE_SIZES: readonly number[] = [10, DEFAULT_CHANGES_PAGE_SIZE, 50, 100];

/** The URL query parameters the page shown and its size are kept in. */
export const PAGE_QUERY_PARAM = 'page';
export const PAGE_SIZE_QUERY_PARAM = 'page_size';

/** What the pager says. */
export const CHANGES_PAGINATION_LABELS: PaginationLabels = {
  previous: 'Previous',
  next: 'Next',
  page: 'Page',
};

/** The page a URL asks for: anything that is not a whole number from 1 up is the first page. */
export function requestedChangesPage(raw: string | undefined): number {
  const page = Number(raw ?? FIRST_CHANGES_PAGE);
  return Number.isInteger(page) && page >= FIRST_CHANGES_PAGE ? page : FIRST_CHANGES_PAGE;
}

/** How many changes a page holds: the URL's choice if it is one on offer, else the default. */
export function requestedChangesPageSize(raw: string | undefined): number {
  const size = Number(raw);
  return CHANGES_PAGE_SIZES.includes(size) ? size : DEFAULT_CHANGES_PAGE_SIZE;
}

/** The URL query a page is kept in, leaving out the first page and the usual size. */
export function changesPagingQuery(
  page: number,
  pageSize: number,
): Record<string, string | undefined> {
  return {
    [PAGE_QUERY_PARAM]: page === FIRST_CHANGES_PAGE ? undefined : String(page),
    [PAGE_SIZE_QUERY_PARAM]: pageSize === DEFAULT_CHANGES_PAGE_SIZE ? undefined : String(pageSize),
  };
}
