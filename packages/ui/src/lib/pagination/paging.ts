/**
 * The arithmetic of paging through a list, kept apart from any component so the same rules serve
 * a client-side slice and the buttons that drive it. Pages are 1-based, as a reader counts them.
 */

/** A page button, or the gap standing in for the pages left out between two of them. */
export type PageItem = number | 'gap';

/** The first and last position (1-based, inclusive) shown on a page; both 0 for an empty list. */
export interface PageRange {
  readonly first: number;
  readonly last: number;
}

/** How many pages `total` items make at `pageSize` per page; an empty list still has one page. */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** The nearest page that exists, so a stale page number (from a URL, or after a filter) is harmless. */
export function clampPage(page: number, count: number): number {
  if (!Number.isFinite(page)) {
    return 1;
  }
  return Math.min(Math.max(1, Math.trunc(page)), count);
}

/** The items that belong on `page`. */
export function pageSlice<T>(items: readonly T[], page: number, pageSize: number): T[] {
  const start = (clampPage(page, pageCount(items.length, pageSize)) - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

/** Which positions `page` shows out of `total`, for a line such as "Showing 26–50 of 508". */
export function pageRange(page: number, pageSize: number, total: number): PageRange {
  if (total === 0) {
    return { first: 0, last: 0 };
  }
  const current = clampPage(page, pageCount(total, pageSize));
  const first = (current - 1) * pageSize + 1;
  return { first, last: Math.min(total, first + pageSize - 1) };
}

/**
 * The page buttons to offer: always the first and last page, the current one with `siblings`
 * either side, and a single gap wherever pages are left out. A gap that would hide just one page
 * shows that page instead, since a gap is no shorter than the number it replaces.
 */
export function visiblePages(current: number, count: number, siblings = 1): PageItem[] {
  const pages = new Set<number>([1, count]);
  for (let page = current - siblings; page <= current + siblings; page++) {
    if (page >= 1 && page <= count) {
      pages.add(page);
    }
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const items: PageItem[] = [];
  sorted.forEach((page, index) => {
    const previous = sorted[index - 1];
    if (previous !== undefined && page - previous > 1) {
      items.push(page - previous === 2 ? previous + 1 : 'gap');
    }
    items.push(page);
  });
  return items;
}
