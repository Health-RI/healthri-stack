import { convertToParamMap } from '@angular/router';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_QUERY_PARAM,
  PAGE_SIZE_QUERY_PARAM,
  pagingQueryParams,
  requestedPage,
  requestedPageSize,
} from './list-paging';

const query = (params: Record<string, string>) => convertToParamMap(params);

describe('list paging in the URL', () => {
  it('asks for the first page when the URL does not say', () => {
    expect(requestedPage(query({}))).toBe(1);
  });

  it('reads a page number, and takes anything else for the first page', () => {
    expect(requestedPage(query({ [PAGE_QUERY_PARAM]: '4' }))).toBe(4);
    for (const bad of ['0', '-2', '1.5', 'abc', '']) {
      expect({ bad, page: requestedPage(query({ [PAGE_QUERY_PARAM]: bad })) }).toEqual({
        bad,
        page: 1,
      });
    }
  });

  it('accepts only a page size on offer', () => {
    expect(requestedPageSize(query({ [PAGE_SIZE_QUERY_PARAM]: '50' }))).toBe(50);
    expect(requestedPageSize(query({ [PAGE_SIZE_QUERY_PARAM]: '7' }))).toBe(DEFAULT_PAGE_SIZE);
    expect(requestedPageSize(query({}))).toBe(DEFAULT_PAGE_SIZE);
  });

  it('leaves the first page and the usual size out of the URL', () => {
    expect(pagingQueryParams({ page: 1, pageSize: DEFAULT_PAGE_SIZE })).toEqual({
      [PAGE_QUERY_PARAM]: undefined,
      [PAGE_SIZE_QUERY_PARAM]: undefined,
    });
    expect(pagingQueryParams({ page: 3, pageSize: 50 })).toEqual({
      [PAGE_QUERY_PARAM]: '3',
      [PAGE_SIZE_QUERY_PARAM]: '50',
    });
  });
});
