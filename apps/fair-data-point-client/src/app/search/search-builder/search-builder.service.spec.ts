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
import {
  MINE_QUERY_PARAM,
  SCHEMA_QUERY_PARAM,
  SearchBuilderService,
  TYPE_QUERY_PARAM,
} from './search-builder.service';

const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const typesUrl = `${resourcesUrl}/types`;
const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;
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

/** Matches a SPARQL request whose query starts with `prefix`: a search (`SELECT DISTINCT ?g`), a
 * facet's values (`?value`), a number's bounds (`SELECT (MIN`) or the fields in use (`?predicate`). */
const sparql =
  (prefix: string, containing = '') =>
  (request: { url: string; params: { get(name: string): string | null } }): boolean => {
    const query = request.params.get('query') ?? '';
    return request.url === searchUrl && query.startsWith(prefix) && query.includes(containing);
  };
const SEARCH = 'SELECT DISTINCT ?g';
const VALUES = 'SELECT DISTINCT ?value';
const BOUNDS = 'SELECT (MIN';
const USAGE = 'SELECT DISTINCT ?predicate';

/** A SPARQL JSON answer binding `variable` once per value. */
function sparqlAnswer(variable: string, values: string[]): string {
  return JSON.stringify({
    head: { vars: [variable] },
    results: { bindings: values.map((value) => ({ [variable]: { type: 'literal', value } })) },
  });
}

const resourceFixture = {
  id: '33333333-3333-3333-3333-333333333333',
  owner_subject: 'alice',
  state: 'published',
  created_at: '2026-01-01T00:00:00Z',
  schema_links: [],
};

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

  /** Creates the service at `url`, whose query holds the schemas and the search. */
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

  /**
   * Answers which properties the scoped resources use - asked once there are any - with
   * `predicates`.
   */
  async function flushUsage(predicates: string[] = []): Promise<void> {
    httpMock.expectOne(sparql(USAGE)).flush(sparqlAnswer('predicate', predicates));
    await settle();
  }

  /** Flushes the unscoped `/api/resources` fetch a service with no schema selected makes. */
  async function flushUnscopedResources(resources: (typeof resourceFixture)[] = []): Promise<void> {
    httpMock
      .expectOne((request) => request.url === resourcesUrl && !request.params.has('schema_ids'))
      .flush(resources);
    await settle();
    if (resources.length > 0) {
      await flushUsage();
    }
  }

  /** Flushes what selecting schema A costs: its summary, its SHACL, and the scoped resource list. */
  async function flushSchemaA(resources: (typeof resourceFixture)[] = []): Promise<void> {
    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(titleShacl);
    httpMock
      .expectOne(
        (candidate) =>
          candidate.url === resourcesUrl && candidate.params.get('schema_ids') === schemaAId,
      )
      .flush(resources);
    await settle();
    if (resources.length > 0) {
      await flushUsage([TITLE]);
    }
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('lists every resource unfiltered when no schema is selected and the search is empty', async () => {
    await start();
    await flushUnscopedResources([resourceFixture]);

    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
    expect(service.results.value()?.executedQuery).toBeNull();
    expect(service.fields()).toEqual([]);
  });

  it('reads the selected schemas from the URL, and merges their property shapes into fields', async () => {
    await start(url([SCHEMA_QUERY_PARAM, schemaAId]));
    await settle();
    await flushSchemaA();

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
    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(shacl);
    httpMock
      .expectOne(
        (candidate) => candidate.url === resourcesUrl && candidate.params.has('schema_ids'),
      )
      .flush([resourceFixture]);
    await settle();
    expect(service.fields().every((field) => field.inUse === undefined)).toBe(true);

    await flushUsage([TITLE]);

    expect(service.fields().map((field) => [field.path, field.inUse])).toEqual([
      [TITLE, true],
      ['urn:e2e:unused', false],
    ]);
  });

  it('scopes the resources REST call to every selected schema, comma-joined', async () => {
    await start(url([SCHEMA_QUERY_PARAM, schemaAId], [SCHEMA_QUERY_PARAM, schemaBId]));
    await settle();

    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(titleShacl);
    httpMock.expectOne(`${schemasUrl}/${schemaBId}`).flush(schemaSummary(schemaBId, 'Schema B'));
    httpMock.expectOne(`${schemasUrl}/${schemaBId}/effective-shacl`).flush(titleShacl);
    await settle();

    const request = httpMock.expectOne(
      (candidate) => candidate.url === resourcesUrl && candidate.params.has('schema_ids'),
    );
    expect(request.request.params.get('schema_ids')).toBe(`${schemaAId},${schemaBId}`);
    request.flush([]);
  });

  it("ignores a selection on a field that isn't among the current fields", async () => {
    await start(url([FacetQueryParam.value, `${TITLE}|report`]));
    await flushUnscopedResources([resourceFixture]);

    // No field known yet (no schema selected), so the selection can't resolve to a real field:
    // no SPARQL call happens, and the REST-scoped list is shown as is.
    httpMock.expectNone(sparql(SEARCH));
    expect(service.results.value()?.executedQuery).toBeNull();
    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
  });

  it('runs a scoped SPARQL query for a search on a known field, and intersects the results', async () => {
    await start(
      url([SCHEMA_QUERY_PARAM, schemaAId], [FacetQueryParam.value, `${TITLE}|Annual report`]),
    );
    await settle();
    await flushSchemaA([resourceFixture]);

    const request = httpMock.expectOne(sparql(SEARCH, 'Annual report'));
    request.flush(sparqlAnswer('g', [`urn:fair-data-point:resources:${resourceFixture.id}`]));
    await settle();

    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
    expect(service.lastExecutedQuery()).toContain('Annual report');
  });

  it('asks the server to search the text, so no SPARQL is needed for it', async () => {
    await start(url([FacetQueryParam.text, 'cohort']));

    httpMock
      .expectOne((request) => request.url === resourcesUrl && request.params.get('q') === 'cohort')
      .flush([resourceFixture]);
    await settle();
    await flushUsage();

    httpMock.expectNone(sparql(SEARCH));
    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
    expect(service.results.value()?.executedQuery).toBeNull();
  });

  it('asks the server for the resource type and own resources the URL names', async () => {
    await start(url([TYPE_QUERY_PARAM, 'http://example.org/Thing'], [MINE_QUERY_PARAM, 'true']));

    const request = httpMock.expectOne((candidate) => candidate.url === resourcesUrl);
    expect(request.request.params.get('type')).toBe('http://example.org/Thing');
    expect(request.request.params.get('mine')).toBe('true');
    request.flush([]);
    expect(service.resourceType()).toBe('http://example.org/Thing');
    expect(service.mineOnly()).toBe(true);
  });

  it('fetches the list again when the text in the URL changes', async () => {
    await start();
    await flushUnscopedResources([resourceFixture]);

    await navigate(url([FacetQueryParam.text, 'cohort']));

    httpMock
      .expectOne((request) => request.url === resourcesUrl && request.params.get('q') === 'cohort')
      .flush([]);
    await settle();
    expect(service.facetSearch()).toEqual(withText(EMPTY_FACET_SEARCH, 'cohort'));
  });

  it('keeps every filter together in the URL, leaving out the ones that are off', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const service = TestBed.inject(SearchBuilderService);

    expect(
      service.queryParams({
        search: toggleValue(EMPTY_FACET_SEARCH, TITLE, 'x'),
        schemaIds: [schemaAId],
        type: 'http://example.org/Thing',
        mine: true,
      }),
    ).toEqual({
      [FacetQueryParam.text]: undefined,
      [FacetQueryParam.value]: [`${TITLE}|x`],
      [FacetQueryParam.range]: undefined,
      [SCHEMA_QUERY_PARAM]: [schemaAId],
      [TYPE_QUERY_PARAM]: 'http://example.org/Thing',
      [MINE_QUERY_PARAM]: 'true',
    });
    expect(
      service.queryParams({ search: EMPTY_FACET_SEARCH, schemaIds: [], type: null, mine: false }),
    ).toEqual({
      [FacetQueryParam.text]: undefined,
      [FacetQueryParam.value]: undefined,
      [FacetQueryParam.range]: undefined,
      [SCHEMA_QUERY_PARAM]: undefined,
      [TYPE_QUERY_PARAM]: undefined,
      [MINE_QUERY_PARAM]: undefined,
    });
  });

  it('offers no values before any resource has been scoped', async () => {
    await start();
    let received: FacetValues | undefined;

    service.values(titleField, 'a').subscribe((values) => (received = values));

    expect(received).toEqual({ values: [], complete: true });
    await flushUnscopedResources([]);
  });

  it('offers the values that exist across the scoped resources, narrowed by text', async () => {
    await start();
    await flushUnscopedResources([resourceFixture]);

    let received: FacetValues | undefined;
    service.values(titleField, 'ann').subscribe((values) => (received = values));

    httpMock.expectOne(sparql(VALUES, 'ann')).flush(sparqlAnswer('value', ['Annual report']));

    expect(received).toEqual({ values: ['Annual report'], complete: true });
  });

  it("reads a number field's bounds across the scoped resources", async () => {
    await start();
    await flushUnscopedResources([resourceFixture]);

    let received: NumberBounds | null | undefined;
    service.bounds(titleField).subscribe((bounds) => (received = bounds));

    httpMock.expectOne(sparql(BOUNDS)).flush(
      JSON.stringify({
        head: { vars: ['min', 'max'] },
        results: { bindings: [{ min: { value: '1' }, max: { value: '9' } }] },
      }),
    );

    expect(received).toEqual({ min: 1, max: 9 });
  });
});
