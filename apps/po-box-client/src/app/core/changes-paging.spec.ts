import {
  changesPagingQuery,
  requestedChangesPage,
  requestedChangesPageSize,
} from './changes-paging';

describe('changes paging', () => {
  it('asks for the first page unless the URL names a whole page number', () => {
    expect(requestedChangesPage(undefined)).toBe(1);
    expect(requestedChangesPage('3')).toBe(3);
    for (const bad of ['0', '-2', '1.5', 'x', '']) {
      expect(requestedChangesPage(bad)).toBe(1);
    }
  });

  it('uses the page size of the URL only when it is one on offer', () => {
    expect(requestedChangesPageSize('50')).toBe(50);
    expect(requestedChangesPageSize('7')).toBe(20);
    expect(requestedChangesPageSize('100000')).toBe(20);
    expect(requestedChangesPageSize(undefined)).toBe(20);
  });

  it('leaves the first page and the usual size out of the URL', () => {
    expect(changesPagingQuery(1, 20)).toEqual({ page: undefined, page_size: undefined });
    expect(changesPagingQuery(3, 50)).toEqual({ page: '3', page_size: '50' });
  });
});
