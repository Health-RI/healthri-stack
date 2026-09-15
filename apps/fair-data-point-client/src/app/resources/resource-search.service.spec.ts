import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { ResourceSearchService } from './resource-search.service';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourcesUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`;
const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;
const resources = [
  {
    id: '22222222-2222-2222-2222-222222222222',
    metadata_schema_version_id: '33333333-3333-3333-3333-333333333333',
    owner_subject: 'alice',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    metadata_schema_version_id: '55555555-5555-5555-5555-555555555555',
    owner_subject: 'bob',
    created_at: '2026-01-02T00:00:00Z',
  },
];

describe('ResourceSearchService', () => {
  let service: ResourceSearchService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ResourceSearchService, provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ResourceSearchService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('returns the ordinary resource list without searching for a blank query', () => {
    let result: typeof resources | undefined;
    service.listForSchema(schemaId, '  ').subscribe((value) => (result = value));

    httpMock.expectOne(resourcesUrl).flush(resources);

    expect(result).toEqual(resources);
    httpMock.expectNone(searchUrl);
  });

  it('builds an escaped SPARQL query and filters summaries by matching resource graphs', () => {
    let result: typeof resources | undefined;
    service.listForSchema(schemaId, 'say "hi"').subscribe((value) => (result = value));

    httpMock.expectOne(resourcesUrl).flush(resources);
    const searchRequest = httpMock.expectOne((request) => request.url === searchUrl);
    expect(searchRequest.request.params.get('query')).toContain(String.raw`say \"hi\"`);
    searchRequest.flush(
      JSON.stringify({
        head: { vars: ['g'] },
        results: {
          bindings: [
            {
              g: {
                type: 'uri',
                value: 'urn:fair-data-point:resources:44444444-4444-4444-4444-444444444444',
              },
            },
          ],
        },
      }),
    );

    expect(result).toEqual([resources[1]]);
  });

  it('ignores non-resource graphs and non-binding SPARQL responses', () => {
    let result: typeof resources | undefined;
    service.listForSchema(schemaId, 'term').subscribe((value) => (result = value));

    httpMock.expectOne(resourcesUrl).flush(resources);
    httpMock.expectOne((request) => request.url === searchUrl).flush(JSON.stringify({ boolean: true }));

    expect(result).toEqual([]);
  });
});
