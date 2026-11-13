import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { DEFAULT_PAGE_SIZE, PAGE_QUERY_PARAM, PAGE_SIZE_QUERY_PARAM } from '../../core/list-paging';
import type { MetadataSchemaPage, MetadataSchemaSummary } from '../schema.model';
import { SCHEMA_SORT_OPTIONS, DEFAULT_SCHEMA_SORT } from './schema-list-sort';
import {
  SCHEMA_SEARCH_QUERY_PARAM,
  SCHEMA_SORT_QUERY_PARAM,
  SchemaListService,
} from './schema-list.service';

const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const isList = (request: { url: string }): boolean => request.url === schemasUrl;

function schema(index: number): MetadataSchemaSummary {
  return {
    id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
    label: `Schema ${String(index)}`,
    version: '1.0.0',
    abstract_schema: false,
    resource_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    target_classes: [],
    extend_schema_ids: [],
  };
}

/** The server's answer: `items` is the page, `total` how many match in all. */
function schemaPage(
  count: number,
  { total = count, page = 1, pageSize = DEFAULT_PAGE_SIZE } = {},
): MetadataSchemaPage {
  return {
    items: Array.from({ length: count }, (_, index) => schema(index)),
    total,
    page,
    page_size: pageSize,
  };
}

// A bare injected service never resolves its resources: they need a real component fixture's
// change detection, as in `search-builder.service.spec.ts`.
@Component({ templateUrl: './schema-list-service-test-host.html' })
class TestHost {
  readonly service = inject(SchemaListService);
}

describe('SchemaListService', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<TestHost>>;
  let service: SchemaListService;
  let httpMock: HttpTestingController;
  let router: Router;

  async function settle(): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function start(url = '/schemas'): Promise<void> {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'schemas', component: TestHost }]),
      ],
    });
    router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    fixture = TestBed.createComponent(TestHost);
    service = fixture.componentInstance.service;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  /** Answers the list request the service makes for its current URL, and returns what it asked. */
  async function answerList(body: MetadataSchemaPage) {
    const request = httpMock.expectOne(isList);
    request.flush(body);
    await settle();
    return request.request;
  }

  async function navigate(url: string): Promise<void> {
    await router.navigateByUrl(url);
    await settle();
  }

  const url = (...params: [string, string][]): string =>
    `/schemas?${new URLSearchParams(params).toString()}`;

  afterEach(() => {
    httpMock.verify();
  });

  it('asks for the first page of the default order, with no text, when the URL says nothing', async () => {
    await start();

    const request = await answerList(schemaPage(2));

    expect(request.params.has('q')).toBe(false);
    expect(request.params.get('sort')).toBe(DEFAULT_SCHEMA_SORT.sort);
    expect(request.params.get('direction')).toBe(DEFAULT_SCHEMA_SORT.direction);
    expect(request.params.get('page')).toBe('1');
    expect(request.params.get('page_size')).toBe(String(DEFAULT_PAGE_SIZE));
    expect(service.schemas()).toHaveLength(2);
    expect(service.total()).toBe(2);
  });

  it('asks the server for exactly the text, order, page and size the URL names', async () => {
    const sort = SCHEMA_SORT_OPTIONS.find((option) => option.key === 'resources-desc');
    await start(
      url(
        [SCHEMA_SEARCH_QUERY_PARAM, 'dcat'],
        [SCHEMA_SORT_QUERY_PARAM, 'resources-desc'],
        [PAGE_QUERY_PARAM, '2'],
        [PAGE_SIZE_QUERY_PARAM, '10'],
      ),
    );

    const request = await answerList(schemaPage(10, { total: 30, page: 2, pageSize: 10 }));

    expect(request.params.get('q')).toBe('dcat');
    expect(request.params.get('sort')).toBe(sort?.sort);
    expect(request.params.get('direction')).toBe(sort?.direction);
    expect(request.params.get('page')).toBe('2');
    expect(request.params.get('page_size')).toBe('10');
    expect(service.text()).toBe('dcat');
    expect(service.sort()).toBe(sort);
    expect(service.pageSize()).toBe(10);
  });

  it('falls back to the default order and size when the URL names ones that do not exist', async () => {
    await start(url([SCHEMA_SORT_QUERY_PARAM, 'nonsense'], [PAGE_SIZE_QUERY_PARAM, '7']));

    const request = await answerList(schemaPage(0));

    expect(request.params.get('sort')).toBe(DEFAULT_SCHEMA_SORT.sort);
    expect(request.params.get('page_size')).toBe(String(DEFAULT_PAGE_SIZE));
  });

  it('shows the last page when the one asked for is past the end', async () => {
    await start(url([PAGE_QUERY_PARAM, '9']));

    const first = await answerList(schemaPage(0, { total: 30, page: 9 }));
    const second = await answerList(schemaPage(5, { total: 30, page: 2 }));

    expect(first.params.get('page')).toBe('9');
    expect(second.params.get('page')).toBe('2');
    expect(service.page()).toBe(2);
    expect(service.schemas()).toHaveLength(5);
  });

  it('shows an empty list, not the last page, when nothing matches at all', async () => {
    await start(url([SCHEMA_SEARCH_QUERY_PARAM, 'nothing']));

    await answerList(schemaPage(0, { total: 0 }));

    expect(service.schemas()).toEqual([]);
    expect(service.total()).toBe(0);
  });

  it('asks again when the URL changes', async () => {
    await start();
    await answerList(schemaPage(1));

    await navigate(url([SCHEMA_SEARCH_QUERY_PARAM, 'health']));
    const request = await answerList(schemaPage(1));

    expect(request.params.get('q')).toBe('health');
  });

  it('describes the positions the page covers', async () => {
    await start(url([PAGE_QUERY_PARAM, '2'], [PAGE_SIZE_QUERY_PARAM, '10']));

    await answerList(schemaPage(10, { total: 28, page: 2, pageSize: 10 }));

    expect(service.pageRange()).toEqual({ first: 11, last: 20 });
    expect(service.total()).toBe(28);
  });

  describe('queryParams', () => {
    const defaults = { page: 1, pageSize: DEFAULT_PAGE_SIZE };

    beforeEach(async () => {
      await start();
      await answerList(schemaPage(0));
    });

    it('leaves out everything that is at its default', () => {
      expect(service.queryParams('', DEFAULT_SCHEMA_SORT, defaults)).toEqual({
        [SCHEMA_SEARCH_QUERY_PARAM]: undefined,
        [SCHEMA_SORT_QUERY_PARAM]: undefined,
        [PAGE_QUERY_PARAM]: undefined,
        [PAGE_SIZE_QUERY_PARAM]: undefined,
      });
    });

    it('treats text that is only whitespace as no text, and trims the rest', () => {
      expect(service.queryParams('   ', DEFAULT_SCHEMA_SORT, defaults)).toMatchObject({
        q: undefined,
      });
      expect(service.queryParams('  dcat ', DEFAULT_SCHEMA_SORT, defaults)).toMatchObject({
        q: 'dcat',
      });
    });

    it('carries a sort, a page and a page size that differ from the defaults', () => {
      const sort = SCHEMA_SORT_OPTIONS[2];

      expect(service.queryParams('x', sort, { page: 3, pageSize: 50 })).toEqual({
        [SCHEMA_SEARCH_QUERY_PARAM]: 'x',
        [SCHEMA_SORT_QUERY_PARAM]: sort.key,
        [PAGE_QUERY_PARAM]: '3',
        [PAGE_SIZE_QUERY_PARAM]: '50',
      });
    });
  });
});
