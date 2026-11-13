import { clampPage, pageCount, pageRange, pageSlice, visiblePages } from './paging';

describe('paging', () => {
  describe('pageCount', () => {
    it('rounds up, and an empty list still has one page', () => {
      expect(pageCount(0, 25)).toBe(1);
      expect(pageCount(25, 25)).toBe(1);
      expect(pageCount(26, 25)).toBe(2);
      expect(pageCount(508, 25)).toBe(21);
    });
  });

  describe('clampPage', () => {
    it('keeps a page that exists and pulls others to the nearest one', () => {
      expect(clampPage(3, 5)).toBe(3);
      expect(clampPage(0, 5)).toBe(1);
      expect(clampPage(-4, 5)).toBe(1);
      expect(clampPage(9, 5)).toBe(5);
      expect(clampPage(2.7, 5)).toBe(2);
      expect(clampPage(Number.NaN, 5)).toBe(1);
    });
  });

  describe('pageSlice', () => {
    const items = [1, 2, 3, 4, 5, 6, 7];

    it('returns the items of the page, the last one possibly short', () => {
      expect(pageSlice(items, 1, 3)).toEqual([1, 2, 3]);
      expect(pageSlice(items, 3, 3)).toEqual([7]);
    });

    it('shows the nearest page for one that does not exist', () => {
      expect(pageSlice(items, 99, 3)).toEqual([7]);
      expect(pageSlice(items, 0, 3)).toEqual([1, 2, 3]);
    });

    it('is empty for an empty list', () => {
      expect(pageSlice([], 1, 3)).toEqual([]);
    });
  });

  describe('pageRange', () => {
    it('gives the first and last position on a page', () => {
      expect(pageRange(1, 25, 508)).toEqual({ first: 1, last: 25 });
      expect(pageRange(21, 25, 508)).toEqual({ first: 501, last: 508 });
    });

    it('is 0 to 0 for an empty list', () => {
      expect(pageRange(1, 25, 0)).toEqual({ first: 0, last: 0 });
    });
  });

  describe('visiblePages', () => {
    it('shows every page when there are few', () => {
      expect(visiblePages(1, 1)).toEqual([1]);
      expect(visiblePages(2, 5)).toEqual([1, 2, 3, 4, 5]);
    });

    it('leaves a gap after the neighbours when the current page is early', () => {
      expect(visiblePages(1, 21)).toEqual([1, 2, 'gap', 21]);
      expect(visiblePages(3, 21)).toEqual([1, 2, 3, 4, 'gap', 21]);
    });

    it('leaves a gap on both sides in the middle', () => {
      expect(visiblePages(10, 21)).toEqual([1, 'gap', 9, 10, 11, 'gap', 21]);
    });

    it('leaves a gap before the neighbours when the current page is late', () => {
      expect(visiblePages(21, 21)).toEqual([1, 'gap', 20, 21]);
    });

    it('shows a lone hidden page instead of a gap standing in for it', () => {
      // Page 2 would be the only one hidden between 1 and 3.
      expect(visiblePages(4, 9)).toEqual([1, 2, 3, 4, 5, 'gap', 9]);
      expect(visiblePages(5, 9)).toEqual([1, 'gap', 4, 5, 6, 'gap', 9]);
    });
  });
});
