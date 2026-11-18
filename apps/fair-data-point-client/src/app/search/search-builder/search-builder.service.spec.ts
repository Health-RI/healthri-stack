import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  EMPTY_FACET_SEARCH,
  FacetQueryParam,
  type FacetValues,
  type FilterField,
  type NumberBounds,
  toggleValue,
  withText,
} from '@health-ri/search-builder';
import { environment } from '../../../environments/environment';
import { CATALOGUE_SORT_OPTIONS, DEFAULT_CATALOGUE_SORT } from '../../catalogue/catalogue-sort';
import { DEFAULT_PAGE_SIZE, PAGE_QUERY_PARAM, PAGE_SIZE_QUERY_PARAM } from '../../core/list-paging';
import {
  MINE_QUERY_PARAM,
  NO_DESCRIPTION_QUERY_PARAM,
  NO_SCHEMA_QUERY_PARAM,
  OUTDATED_SCHEMA_QUERY_PARAM,
  SCHEMA_QUERY_PARAM,
  SORT_QUERY_PARAM,
  SearchBuilderService,
  TYPE_QUERY_PARAM,
  UPDATED_BEFORE_QUERY_PARAM,
} from './search-builder.service';

const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const typesUrl = `${resourcesUrl}/types`;
const usedFieldsUrl = `${resourcesUrl}/facets/used-fields`;
const valuesUrl = `${resourcesUrl}/facets/values`;
const boundsUrl = `${resourcesUrl}/facets/bounds`;
const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;

const schemaAId = '11111111-1111-1111-1111-111111111111';
const schemaBId = '22222222-2222-2222-2222-222222222222';

const titleShacl = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix dct: <http://purl.org/dc/terms/> .
@prefix ex: <http://example.org/> .
ex:ThingShape a sh:NodeShape ;
  sh:targetClass ex:Thing ;
  sh:property [ sh:path dct:title ; sh:name "Title" ; sh:datatype <http://www.w3.org/2001/XMLSchema#string> ] .
`;

function schemaSummary(id: string, label: string) {
  return {
    id,
    label,
    version: '1.0.0',
    abstract_schema: false,
    resource_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    target_classes: ['http://example.org/Thing'],
  };
}

const TITLE = 'http://purl.org/dc/terms/title';

const titleField = {
  path: TITLE,
  origins: [],
  representativeShape: {
    path: TITLE,
    name: 'Title',
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
  },
  hasDatatypeConflict: false,
} satisfies FilterField;

const resourceFixture = {
  id: '33333333-3333-3333-3333-333333333333',
  owned_by_me: true,
  state: 'published',
  types: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  schema_links: [],
};

type ResourceFixture = typeof resourceFixture;

/** The server's answer to a list request: `items` is the page, `total` how many match in all. */
function resourcePage(
  items: ResourceFixture[],
  { total = items.length, page = 1, pageSize = DEFAULT_PAGE_SIZE } = {},
) {
  return { items, total, page, page_size: pageSize };
}

/** `count` resources, each with its own id, in the order the server would list them. */
function resources(count: number): ResourceFixture[] {
  return Array.from({ length: count }, (_, index) => ({
    ...resourceFixture,
    id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
  }));
}

const isList = (request: { url: string }): boolean => request.url === resourcesUrl;

// `rxResource`'s internal effects are only driven by Angular's own change-detection/effect
// scheduling, which requires a real component fixture — a bare `TestBed.inject()`'d service
// never resolves any of its resources at all, confirmed by tracing this directly. Every mutation
// below also needs a microtask turn before `fixture.detectChanges()` (`await Promise.resolve()`)
// for the same reason `resource-list.spec.ts` needs one after a signal-driven `rxResource`
// re-fetch: the resource commits its resolved value through a microtask-scheduled effect queue,
// not synchronously within the code that triggered it.
@Component({ templateUrl: './search-builder-service-test-host.html' })
class TestHost {
  readonly service = inject(SearchBuilderService);
}

describe('SearchBuilderService', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<TestHost>>;
  let service: SearchBuilderService;
  let httpMock: HttpTestingController;
  let router: Router;

  async function settle(): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  /** Creates the service at `url`, whose query holds the schemas, the search, the order and the page. */
  async function start(url = '/search'): Promise<void> {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'search', component: TestHost }]),
      ],
    });
    router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    fixture = TestBed.createComponent(TestHost);
    service = fixture.componentInstance.service;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    // The type filter's options are loaded as soon as the service exists, whatever the URL says.
    httpMock.expectOne(typesUrl).flush([]);
  }

  /** Moves to `url` and lets the service react to it. */
  async function navigate(url: string): Promise<void> {
    await router.navigateByUrl(url);
    await settle();
  }

  const url = (...params: [string, string][]): string =>
    `/search?${new URLSearchParams(params).toString()}`;

  /** Answers the list request the service makes for its current URL, and returns what it asked. */
  async function answerList(body: ReturnType<typeof resourcePage>) {
    const request = httpMock.expectOne(isList);
    request.flush(body);
    await settle();
    return request.request;
  }

  /** Answers which properties the resources in scope use: asked whenever the scope changes. */
  async function answerUsedFields(paths: string[] = []): Promise<void> {
    httpMock.expectOne((request) => request.url === usedFieldsUrl).flush(paths);
    await settle();
  }

  /** Answers a plain start: the first page, and which fields are in use. */
  async function answerStart(items: ResourceFixture[] = [], paths: string[] = []): Promise<void> {
    await answerList(resourcePage(items));
    await answerUsedFields(paths);
  }

  /** Flushes what selecting schema A costs: its summary and its SHACL. */
  function answerSchemaA(shacl = titleShacl): void {
    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(shacl);
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('asks for the first page of everything, newest update first, when nothing is chosen', async () => {
    await start();

    const request = await answerList(resourcePage([resourceFixture]));
    await answerUsedFields();

    expect(request.params.get('page')).toBe('1');
    expect(request.params.get('page_size')).toBe(String(DEFAULT_PAGE_SIZE));
    expect(request.params.get('sort')).toBe('updated');
    expect(request.params.get('direction')).toBe('desc');
    expect(request.params.has('schema_ids')).toBe(false);
    expect(service.pageResources()).toEqual([resourceFixture]);
    expect(service.total()).toBe(1);
    expect(service.fields()).toEqual([]);
  });

  it('reads the selected schemas from the URL, and merges their property shapes into fields', async () => {
    await start(url([SCHEMA_QUERY_PARAM, schemaAId]));
    await settle();
    answerSchemaA();
    await answerStart();

    expect(service.selectedSchemaIds()).toEqual([schemaAId]);
    expect(service.fields().map((field) => field.path)).toEqual([TITLE]);
    expect(service.schemaLabels()).toEqual(['Schema A']);
  });

  it('marks each field in use or not by the properties the scoped resources have', async () => {
    const shacl = titleShacl.replace(
      ' ] .',
      ' ] ;\n  sh:property [ sh:path <urn:e2e:unused> ; sh:name "Unused" ] .',
    );
    await start(url([SCHEMA_QUERY_PARAM, schemaAId]));
    await settle();
    answerSchemaA(shacl);
    await answerList(resourcePage([resourceFixture]));
    await settle();
    expect(service.fields().every((field) => field.inUse === undefined)).toBe(true);

    await answerUsedFields([TITLE]);

    expect(service.fields().map((field) => [field.path, field.inUse])).toEqual([
      [TITLE, true],
      ['urn:e2e:unused', false],
    ]);
  });

  it('scopes the list to every selected schema, comma-joined', async () => {
    await start(url([SCHEMA_QUERY_PARAM, schemaAId], [SCHEMA_QUERY_PARAM, schemaBId]));
    await settle();
    answerSchemaA();
    httpMock.expectOne(`${schemasUrl}/${schemaBId}`).flush(schemaSummary(schemaBId, 'Schema B'));
    httpMock.expectOne(`${schemasUrl}/${schemaBId}/effective-shacl`).flush(titleShacl);

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(request.params.get('schema_ids')).toBe(`${schemaAId},${schemaBId}`);
  });

  it('hands the field filters to the server, one parameter per value and per range', async () => {
    const query = new URLSearchParams();
    query.append(FacetQueryParam.value, `${TITLE}|Annual report`);
    query.append(FacetQueryParam.value, `${TITLE}|Budget`);
    query.append(FacetQueryParam.range, 'urn:e2e:issued|2020-01-01|');
    await start(`/search?${query.toString()}`);

    const request = await answerList(resourcePage([resourceFixture]));
    await answerUsedFields();

    expect(request.params.getAll('facet_value')).toEqual([
      `${TITLE}|Annual report`,
      `${TITLE}|Budget`,
    ]);
    expect(request.params.getAll('facet_range')).toEqual(['urn:e2e:issued|2020-01-01|']);
  });

  it('asks the server to search the text', async () => {
    await start(url([FacetQueryParam.text, 'cohort']));

    const request = await answerList(resourcePage([resourceFixture]));
    await answerUsedFields();

    expect(request.params.get('q')).toBe('cohort');
  });

  it('asks the server for the resource type and own resources the URL names', async () => {
    await start(url([TYPE_QUERY_PARAM, 'http://example.org/Thing'], [MINE_QUERY_PARAM, 'true']));

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(request.params.get('type')).toBe('http://example.org/Thing');
    expect(request.params.get('mine')).toBe('true');
    expect(service.resourceType()).toBe('http://example.org/Thing');
    expect(service.mineOnly()).toBe(true);
  });

  it('fetches the list again when the text in the URL changes', async () => {
    await start();
    await answerStart([resourceFixture]);

    await navigate(url([FacetQueryParam.text, 'cohort']));

    const request = await answerList(resourcePage([]));
    await answerUsedFields();
    expect(request.params.get('q')).toBe('cohort');
    expect(service.facetSearch()).toEqual(withText(EMPTY_FACET_SEARCH, 'cohort'));
  });

  it('keeps every filter together in the URL, leaving out the ones that are off', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const service = TestBed.inject(SearchBuilderService);
    const titleDescending = CATALOGUE_SORT_OPTIONS.find((option) => option.key === 'title-desc');
    expect(titleDescending).toBeDefined();

    expect(
      service.queryParams(
        {
          search: toggleValue(EMPTY_FACET_SEARCH, TITLE, 'x'),
          schemaIds: [schemaAId],
          type: 'http://example.org/Thing',
          mine: true,
          noSchema: true,
          noDescription: true,
          outdatedSchema: true,
          updatedBefore: '2026-01-31',
          sort: titleDescending ?? DEFAULT_CATALOGUE_SORT,
        },
        { page: 3, pageSize: 50 },
      ),
    ).toEqual({
      [FacetQueryParam.text]: undefined,
      [FacetQueryParam.value]: [`${TITLE}|x`],
      [FacetQueryParam.range]: undefined,
      [SCHEMA_QUERY_PARAM]: [schemaAId],
      [TYPE_QUERY_PARAM]: 'http://example.org/Thing',
      [MINE_QUERY_PARAM]: 'true',
      [NO_SCHEMA_QUERY_PARAM]: 'true',
      [NO_DESCRIPTION_QUERY_PARAM]: 'true',
      [OUTDATED_SCHEMA_QUERY_PARAM]: 'true',
      [UPDATED_BEFORE_QUERY_PARAM]: '2026-01-31',
      [SORT_QUERY_PARAM]: 'title-desc',
      [PAGE_QUERY_PARAM]: '3',
      [PAGE_SIZE_QUERY_PARAM]: '50',
    });
    expect(
      service.queryParams(
        {
          search: EMPTY_FACET_SEARCH,
          schemaIds: [],
          type: null,
          mine: false,
          noSchema: false,
          noDescription: false,
          outdatedSchema: false,
          updatedBefore: null,
          sort: DEFAULT_CATALOGUE_SORT,
        },
        { page: 1, pageSize: DEFAULT_PAGE_SIZE },
      ),
    ).toEqual({
      [FacetQueryParam.text]: undefined,
      [FacetQueryParam.value]: undefined,
      [FacetQueryParam.range]: undefined,
      [SCHEMA_QUERY_PARAM]: undefined,
      [TYPE_QUERY_PARAM]: undefined,
      [MINE_QUERY_PARAM]: undefined,
      [NO_SCHEMA_QUERY_PARAM]: undefined,
      [NO_DESCRIPTION_QUERY_PARAM]: undefined,
      [OUTDATED_SCHEMA_QUERY_PARAM]: undefined,
      [UPDATED_BEFORE_QUERY_PARAM]: undefined,
      [SORT_QUERY_PARAM]: undefined,
      [PAGE_QUERY_PARAM]: undefined,
      [PAGE_SIZE_QUERY_PARAM]: undefined,
    });
  });

  it('asks the server for the order, the day and "no schema" the URL names', async () => {
    await start(
      url(
        [NO_SCHEMA_QUERY_PARAM, 'true'],
        [UPDATED_BEFORE_QUERY_PARAM, '2026-01-31'],
        [SORT_QUERY_PARAM, 'title-desc'],
      ),
    );

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(request.params.get('no_schema')).toBe('true');
    expect(request.params.get('updated_before')).toBe('2026-01-31');
    expect(request.params.get('sort')).toBe('title');
    expect(request.params.get('direction')).toBe('desc');
    expect(service.noSchemaOnly()).toBe(true);
    expect(service.updatedBefore()).toBe('2026-01-31');
    expect(service.sort().key).toBe('title-desc');
  });

  it('says whether a record-keeping filter is on, and not for a search or a type', async () => {
    await start(url([FacetQueryParam.text, 'cohort'], [TYPE_QUERY_PARAM, 'http://example.org/T']));
    await answerStart();
    expect(service.recordKeepingActive()).toBe(false);

    for (const param of [
      [MINE_QUERY_PARAM, 'true'],
      [NO_SCHEMA_QUERY_PARAM, 'true'],
      [NO_DESCRIPTION_QUERY_PARAM, 'true'],
      [OUTDATED_SCHEMA_QUERY_PARAM, 'true'],
      [UPDATED_BEFORE_QUERY_PARAM, '2026-01-31'],
    ] as [string, string][]) {
      await navigate(url(param));
      await answerStart();
      expect(service.recordKeepingActive()).toBe(true);
    }
  });

  it('ignores an order or a day in the URL it cannot read', async () => {
    await start(url([SORT_QUERY_PARAM, 'sideways'], [UPDATED_BEFORE_QUERY_PARAM, 'last week']));

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(request.params.has('updated_before')).toBe(false);
    expect(request.params.get('sort')).toBe('updated');
    expect(service.updatedBefore()).toBeNull();
    expect(service.sort()).toBe(DEFAULT_CATALOGUE_SORT);
  });

  it('does not send the schemas along with "no schema", which the server refuses as a pair', async () => {
    await start(url([NO_SCHEMA_QUERY_PARAM, 'true'], [SCHEMA_QUERY_PARAM, schemaAId]));
    await settle();
    // The schema's own fields are still looked up, since the URL still names it.
    answerSchemaA();

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(request.params.has('schema_ids')).toBe(false);
    expect(request.params.get('no_schema')).toBe('true');
  });

  it('turns the description and outdated-schema filters on from the URL and asks the server for them', async () => {
    await start(url([NO_DESCRIPTION_QUERY_PARAM, 'true'], [OUTDATED_SCHEMA_QUERY_PARAM, 'true']));

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(service.noDescriptionOnly()).toBe(true);
    expect(service.outdatedSchemaOnly()).toBe(true);
    expect(request.params.get('no_description')).toBe('true');
    expect(request.params.get('outdated_schema')).toBe('true');
  });

  it('does not ask for the description and outdated-schema filters when they are off', async () => {
    await start();

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(service.noDescriptionOnly()).toBe(false);
    expect(service.outdatedSchemaOnly()).toBe(false);
    expect(request.params.has('no_description')).toBe(false);
    expect(request.params.has('outdated_schema')).toBe(false);
  });

  it('drops "outdated schema" when "no schema" is also named, which the server refuses as a pair', async () => {
    await start(url([NO_SCHEMA_QUERY_PARAM, 'true'], [OUTDATED_SCHEMA_QUERY_PARAM, 'true']));

    const request = await answerList(resourcePage([]));
    await answerUsedFields();

    expect(request.params.get('no_schema')).toBe('true');
    expect(request.params.has('outdated_schema')).toBe(false);
  });

  describe('paging', () => {
    it('shows the page the server answered, with the total across all pages', async () => {
      await start();
      await answerList(resourcePage(resources(25), { total: 60 }));
      await answerUsedFields();

      expect(service.total()).toBe(60);
      expect(service.pageResources()).toHaveLength(25);
      expect(service.page()).toBe(1);
      expect(service.pageSize()).toBe(DEFAULT_PAGE_SIZE);
      expect(service.pageRange()).toEqual({ first: 1, last: 25 });
    });

    it('asks the server for the page and page size the URL names', async () => {
      await start(url([PAGE_QUERY_PARAM, '3'], [PAGE_SIZE_QUERY_PARAM, '10']));

      const request = await answerList(
        resourcePage(resources(10), { total: 60, page: 3, pageSize: 10 }),
      );
      await answerUsedFields();

      expect(request.params.get('page')).toBe('3');
      expect(request.params.get('page_size')).toBe('10');
      expect(service.page()).toBe(3);
      expect(service.pageRange()).toEqual({ first: 21, last: 30 });
    });

    it('ignores a page size that is not on offer, and a page that is not a number', async () => {
      await start(url([PAGE_QUERY_PARAM, 'abc'], [PAGE_SIZE_QUERY_PARAM, '7']));

      const request = await answerList(resourcePage([]));
      await answerUsedFields();

      expect(request.params.get('page_size')).toBe(String(DEFAULT_PAGE_SIZE));
      expect(request.params.get('page')).toBe('1');
    });

    it('fetches the next page from the server rather than slicing the first', async () => {
      await start();
      await answerList(resourcePage(resources(25), { total: 60 }));
      await answerUsedFields();

      await navigate(url([PAGE_QUERY_PARAM, '2']));

      const request = await answerList(resourcePage(resources(25), { total: 60, page: 2 }));
      expect(request.params.get('page')).toBe('2');
      expect(service.page()).toBe(2);
      // Another page of the same list leaves the scope alone: the fields in use are not asked again.
      httpMock.expectNone((candidate) => candidate.url === usedFieldsUrl);
    });

    it('shows the last page for one past the end', async () => {
      await start(url([PAGE_QUERY_PARAM, '99']));
      // Past the end the server has no items, but still knows the total.
      const first = httpMock.expectOne(isList);
      expect(first.request.params.get('page')).toBe('99');
      first.flush(resourcePage([], { total: 60, page: 99 }));
      await settle();

      const retry = httpMock.expectOne(isList);
      expect(retry.request.params.get('page')).toBe('3');
      retry.flush(resourcePage(resources(10), { total: 60, page: 3 }));
      await settle();
      await answerUsedFields();

      expect(service.page()).toBe(3);
      expect(service.pageResources()).toHaveLength(10);
    });

    it('shows nothing, without asking for another page, when nothing matches', async () => {
      await start(url([PAGE_QUERY_PARAM, '2']));

      await answerList(resourcePage([], { total: 0, page: 2 }));
      await answerUsedFields();

      httpMock.expectNone(isList);
      expect(service.total()).toBe(0);
      expect(service.pageRange()).toEqual({ first: 0, last: 0 });
    });
  });

  describe('what a facet offers', () => {
    it('asks the server for the values a field has across the resources in scope', async () => {
      await start(
        url([TYPE_QUERY_PARAM, 'http://example.org/Thing'], [FacetQueryParam.text, 'cohort']),
      );
      await answerList(resourcePage([]));
      await answerUsedFields();
      let received: FacetValues | undefined;

      service.values(titleField, 'ann').subscribe((values) => (received = values));

      const request = httpMock.expectOne((candidate) => candidate.url === valuesUrl);
      expect(request.request.params.get('field')).toBe(TITLE);
      expect(request.request.params.get('contains')).toBe('ann');
      expect(request.request.params.get('type')).toBe('http://example.org/Thing');
      expect(request.request.params.get('q')).toBe('cohort');
      request.flush({ values: ['Annual report'], complete: true });
      expect(received).toEqual({ values: ['Annual report'], complete: true });
    });

    it("reads a number field's bounds, and none when it has no numbers", async () => {
      await start();
      await answerStart();
      const received: (NumberBounds | null)[] = [];

      service.bounds(titleField).subscribe((bounds) => received.push(bounds));
      service.bounds(titleField).subscribe((bounds) => received.push(bounds));

      const [first, second] = httpMock.match((candidate) => candidate.url === boundsUrl);
      expect(first.request.params.get('field')).toBe(TITLE);
      first.flush({ min: 2, max: 40 });
      second.flush({ min: null, max: null });
      expect(received).toEqual([{ min: 2, max: 40 }, null]);
    });
  });
});
