import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { ResourceSearchService } from './resource-search.service';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;
const resources = [
  {
    id: '22222222-2222-2222-2222-222222222222',
    owner_subject: 'alice',
    state: 'published',
    created_at: '2026-01-01T00:00:00Z',
    schema_links: [
      { schema_id: schemaId, metadata_schema_version_id: 'v1', version: '1.0.0', label: 'Thing' },
    ],
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    owner_subject: 'bob',
    state: 'published',
    created_at: '2026-01-02T00:00:00Z',
    schema_links: [
      { schema_id: schemaId, metadata_schema_version_id: 'v1', version: '1.0.0', label: 'Thing' },
    ],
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
    service.list(schemaId, '  ').subscribe((value) => (result = value));

    httpMock.expectOne((request) => request.url === resourcesUrl).flush(resources);

    expect(result).toEqual(resources);
    httpMock.expectNone(searchUrl);
  });

  it('builds an escaped SPARQL query and filters summaries by matching resource graphs', () => {
    let result: typeof resources | undefined;
    service.list(schemaId, 'say "hi"').subscribe((value) => (result = value));

    httpMock.expectOne((request) => request.url === resourcesUrl).flush(resources);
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
    service.list(schemaId, 'term').subscribe((value) => (result = value));

    httpMock.expectOne((request) => request.url === resourcesUrl).flush(resources);
    httpMock
      .expectOne((request) => request.url === searchUrl)
      .flush(JSON.stringify({ boolean: true }));

    expect(result).toEqual([]);
  });
});
