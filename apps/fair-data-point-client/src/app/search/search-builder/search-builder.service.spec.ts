import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FilterOperator } from '@health-ri/search-builder';
import { environment } from '../../../environments/environment';
import { SearchBuilderService } from './search-builder.service';

const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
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

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(TestHost);
    service = fixture.componentInstance.service;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function settle(): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  /** Flushes the initial unscoped `/api/resources` fetch every `SearchBuilderService` starts with. */
  async function flushInitialResourceList(
    resources: (typeof resourceFixture)[] = [],
  ): Promise<void> {
    httpMock
      .expectOne((request) => request.url === resourcesUrl && !request.params.has('schema_ids'))
      .flush(resources);
    await settle();
  }

  it('lists every resource unfiltered when no schema is selected and no row is complete', async () => {
    await flushInitialResourceList([resourceFixture]);
    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
    expect(service.results.value()?.executedQuery).toBeNull();
    expect(service.fields()).toEqual([]);
  });

  it('fetches each selected schema and merges their property shapes into fields', async () => {
    await flushInitialResourceList([]);

    service.setSelectedSchemaIds([schemaAId]);
    await settle();

    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(titleShacl);
    httpMock
      .expectOne(
        (request) => request.url === resourcesUrl && request.params.get('schema_ids') === schemaAId,
      )
      .flush([]);
    await settle();

    expect(service.fields().map((field) => field.path)).toEqual(['http://purl.org/dc/terms/title']);
    expect(service.schemaLabels()).toEqual(['Schema A']);
  });

  it('scopes the resources REST call to every selected schema, comma-joined', async () => {
    await flushInitialResourceList([]);

    service.setSelectedSchemaIds([schemaAId, schemaBId]);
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

  it("ignores a complete row whose field path isn't among the current fields", async () => {
    await flushInitialResourceList([resourceFixture]);

    service.updateRow(service.rows()[0].id, {
      fieldPath: 'http://purl.org/dc/terms/title',
      operator: FilterOperator.Contains,
      value: 'report',
    });
    service.search();
    await settle();

    // No field known yet (no schema selected) - the row can't resolve to a real field, so no
    // SPARQL call happens even though every row property is set, and the REST-scoped list isn't
    // refetched either (only `results`' cheap in-memory filtering step re-runs).
    expect(service.results.value()?.executedQuery).toBeNull();
    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
  });

  it('does not narrow results until search() is called, even after editing a row', async () => {
    await flushInitialResourceList([]);
    service.setSelectedSchemaIds([schemaAId]);
    await settle();
    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(titleShacl);
    httpMock
      .expectOne(
        (candidate) =>
          candidate.url === resourcesUrl && candidate.params.get('schema_ids') === schemaAId,
      )
      .flush([resourceFixture]);
    await settle();

    service.updateRow(service.rows()[0].id, {
      fieldPath: 'http://purl.org/dc/terms/title',
      operator: FilterOperator.Contains,
      value: 'report',
    });
    await settle();

    expect(service.results.value()?.executedQuery).toBeNull();
    httpMock.expectNone(searchUrl);
  });

  it('runs a scoped SPARQL query once a filter row matches a known field, and intersects the results', async () => {
    await flushInitialResourceList([]);
    service.setSelectedSchemaIds([schemaAId]);
    await settle();
    httpMock.expectOne(`${schemasUrl}/${schemaAId}`).flush(schemaSummary(schemaAId, 'Schema A'));
    httpMock.expectOne(`${schemasUrl}/${schemaAId}/effective-shacl`).flush(titleShacl);
    httpMock
      .expectOne(
        (candidate) =>
          candidate.url === resourcesUrl && candidate.params.get('schema_ids') === schemaAId,
      )
      .flush([resourceFixture]);
    await settle();

    service.updateRow(service.rows()[0].id, {
      fieldPath: 'http://purl.org/dc/terms/title',
      operator: FilterOperator.Contains,
      value: 'report',
    });
    service.search();
    await settle();

    const request = httpMock.expectOne(
      (candidate) =>
        candidate.url === searchUrl && candidate.params.get('query')?.includes('report') === true,
    );
    request.flush(
      JSON.stringify({
        head: { vars: ['g'] },
        results: {
          bindings: [
            { g: { type: 'uri', value: `urn:fair-data-point:resources:${resourceFixture.id}` } },
          ],
        },
      }),
    );
    await settle();

    expect(service.results.value()?.summaries).toEqual([resourceFixture]);
    expect(service.lastExecutedQuery()).toContain('report');
  });

  it('returns no suggestions before any resource has been scoped', (done) => {
    service.suggestValues('http://purl.org/dc/terms/title', 'a').subscribe((values) => {
      expect(values).toEqual([]);
      done();
    });
    httpMock.expectOne((request) => request.url === resourcesUrl).flush([]);
  });

  it('suggests real existing values once resources are scoped', async () => {
    await flushInitialResourceList([resourceFixture]);

    let suggestions: string[] | undefined;
    service
      .suggestValues('http://purl.org/dc/terms/title', 'ann')
      .subscribe((values) => (suggestions = values));

    const request = httpMock.expectOne(
      (candidate) =>
        candidate.url === searchUrl && candidate.params.get('query')?.includes('ann') === true,
    );
    request.flush(
      JSON.stringify({
        head: { vars: ['value'] },
        results: { bindings: [{ value: { type: 'literal', value: 'Annual report' } }] },
      }),
    );

    expect(suggestions).toEqual(['Annual report']);
  });
});
