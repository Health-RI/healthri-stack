import { SchemaPermissions } from '../schema-permissions';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { DEFAULT_PAGE_SIZE } from '../../core/list-paging';
import type { MetadataSchemaPage, MetadataSchemaSummary } from '../schema.model';
import { SchemaList } from './schema-list';

const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const isList = (request: { url: string }): boolean => request.url === schemasUrl;
const datasetId = '11111111-1111-1111-1111-111111111111';

function schema(
  index: number,
  overrides: Partial<MetadataSchemaSummary> = {},
): MetadataSchemaSummary {
  return {
    id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
    label: `Schema ${String(index)}`,
    version: '1.0.0',
    abstract_schema: false,
    resource_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    target_classes: [],
    extend_schema_ids: [],
    ...overrides,
  };
}

function schemaPage(
  items: MetadataSchemaSummary[],
  { total = items.length, page = 1, pageSize = DEFAULT_PAGE_SIZE } = {},
): MetadataSchemaPage {
  return { items, total, page, page_size: pageSize };
}

/** `count` schemas, each with its own id. */
function schemas(count: number): MetadataSchemaSummary[] {
  return Array.from({ length: count }, (_, index) => schema(index));
}

describe('SchemaList', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<SchemaList>>;
  let httpMock: HttpTestingController;
  let router: Router;
  const canChangeSchemas = signal(true);
  const canChange = (): boolean => canChangeSchemas();

  beforeEach(() => {
    canChangeSchemas.set(true);
  });

  const element = (): HTMLElement => fixture.nativeElement as HTMLElement;

  /** Lets a navigation finish and the resource it triggers start its request. */
  async function settle(): Promise<void> {
    // A macrotask, not `fixture.whenStable()`: that waits on the very request we answer next.
    await new Promise((resolve) => setTimeout(resolve));
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function start(url = '/schemas'): Promise<void> {
    TestBed.configureTestingModule({
      imports: [SchemaList],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'schemas', component: SchemaList }]),
        { provide: SchemaPermissions, useValue: { canChange } },
      ],
    });
    router = TestBed.inject(Router);
    httpMock = TestBed.inject(HttpTestingController);
    await router.navigateByUrl(url);
    fixture = TestBed.createComponent(SchemaList);
    fixture.detectChanges();
  }

  /** Answers the list request for the current URL and returns what it asked. */
  async function answerList(body: MetadataSchemaPage) {
    const request = httpMock.expectOne(isList);
    request.flush(body);
    await settle();
    return request.request;
  }

  async function startWith(body: MetadataSchemaPage, url = '/schemas'): Promise<void> {
    await start(url);
    await answerList(body);
  }

  function type(text: string): void {
    const input = element().querySelector<HTMLInputElement>('#schema-list-search');
    if (!input) {
      throw new Error('no search box');
    }
    input.value = text;
    input.dispatchEvent(new Event('input'));
  }

  function search(text: string): void {
    type(text);
    element()
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
  }

  function control<T extends HTMLElement>(selector: string): T {
    const found = element().querySelector<T>(selector);
    if (!found) {
      throw new Error(`nothing matches ${selector}`);
    }
    return found;
  }

  function choose(select: HTMLSelectElement, value: string): void {
    select.value = value;
    select.dispatchEvent(new Event('change'));
  }

  beforeAll(() => {
    // jsdom does not lay anything out, so it has no `scrollIntoView`, which a page change calls.
    Element.prototype.scrollIntoView = jest.fn();
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('renders the schemas of the page, linked to their pages and to their resources', async () => {
    await startWith(
      schemaPage([schema(1, { id: datasetId, label: 'Dataset', resource_count: 3 })]),
    );

    expect(element().textContent).toContain('Dataset');
    expect(element().querySelector(`a[href="/schemas/${datasetId}"]`)).toBeTruthy();
    expect(
      element().querySelector(`a[href="/resources?schema=${datasetId}"]`)?.textContent?.trim(),
    ).toBe('3');
  });

  it('offers to create a schema to someone who may change schemas', async () => {
    await startWith(schemaPage(schemas(1)));

    expect(element().querySelector('a[href="/schemas/create"]')?.textContent).toContain(
      'Create schema',
    );
  });

  it('offers no way to create a schema to someone who may not change schemas', async () => {
    canChangeSchemas.set(false);
    await startWith(schemaPage(schemas(1)));

    expect(element().querySelector('a[href="/schemas/create"]')).toBeNull();
    expect(element().textContent).not.toContain('Create schema');
  });

  it('says that no schemas are registered when there are none and nobody searched', async () => {
    await startWith(schemaPage([]));

    expect(element().textContent).toContain('No metadata schemas have been registered yet.');
  });

  it('says that nothing matches when a search finds nothing', async () => {
    await startWith(schemaPage([]), '/schemas?q=nothing');

    expect(element().textContent).toContain('No schemas match your search.');
    expect(element().textContent).not.toContain('have been registered');
  });

  it('shows the error banner when the request fails', async () => {
    await start();

    httpMock.expectOne(isList).flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(element().querySelector('ui-banner')?.textContent).toContain(
      'Unable to load metadata schemas.',
    );
  });

  it('searches for the submitted text and returns to the first page', async () => {
    await startWith(schemaPage(schemas(10), { total: 60, page: 3 }), '/schemas?page=3');

    search('  dcat ');
    await settle();
    const request = await answerList(schemaPage(schemas(2)));

    expect(router.url).toBe('/schemas?q=dcat');
    expect(request.params.get('q')).toBe('dcat');
    expect(request.params.get('page')).toBe('1');
  });

  it('does not ask until the search is submitted', async () => {
    await startWith(schemaPage(schemas(2)));

    type('dcat');
    await settle();

    httpMock.expectNone(isList);
    expect(router.url).toBe('/schemas');
  });

  it('orders by the chosen sort, back on the first page', async () => {
    await startWith(schemaPage(schemas(10), { total: 60, page: 2 }), '/schemas?page=2');

    choose(control<HTMLSelectElement>('#schema-list-sort'), 'created-desc');
    await settle();
    const request = await answerList(schemaPage(schemas(10), { total: 60 }));

    expect(router.url).toBe('/schemas?sort=created-desc');
    expect(request.params.get('sort')).toBe('created');
    expect(request.params.get('direction')).toBe('desc');
    expect(request.params.get('page')).toBe('1');
  });

  it('changes how many schemas a page holds, back on the first page', async () => {
    await startWith(schemaPage(schemas(25), { total: 60, page: 2 }), '/schemas?page=2');
    const sizeSelect = element().querySelector<HTMLSelectElement>('ui-page-size select');
    if (!sizeSelect) {
      throw new Error('no page size control');
    }

    choose(sizeSelect, '10');
    await settle();
    const request = await answerList(schemaPage(schemas(10), { total: 60, pageSize: 10 }));

    expect(router.url).toBe('/schemas?per_page=10');
    expect(request.params.get('page_size')).toBe('10');
    expect(request.params.get('page')).toBe('1');
  });

  it('offers no pagination when everything fits on one page', async () => {
    await startWith(schemaPage(schemas(3)));

    expect(element().querySelector('ui-pagination nav')).toBeNull();
  });

  it('offers pages when there are more schemas than fit, and asks for the one clicked', async () => {
    await startWith(schemaPage(schemas(25), { total: 60 }));
    expect(element().textContent).toContain('Showing 1–25 of 60');

    control<HTMLButtonElement>('ui-pagination button[aria-label="Page 2"]').click();
    await settle();
    const request = await answerList(schemaPage(schemas(25), { total: 60, page: 2 }));

    expect(router.url).toBe('/schemas?page=2');
    expect(request.params.get('page')).toBe('2');
  });
});
