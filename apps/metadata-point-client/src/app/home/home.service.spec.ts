import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { testConfig } from '../../testing/test-config';
import { SparqlMediaType } from '../core/sparql-media-type';
import type { Summary } from '../core/summary.model';
import { HomeService } from './home.service';

const DATASET = 'http://www.w3.org/ns/dcat#Dataset';
const CATALOG = 'http://www.w3.org/ns/dcat#Catalog';

const summary: Summary = {
  resource_types: [
    { iri: DATASET, count: 128 },
    { iri: CATALOG, count: 12 },
  ],
  schema_count: 9,
};

describe('HomeService', () => {
  let service: HomeService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(HomeService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('reads the Metadata Point description and the counts from the public API', () => {
    service.about().subscribe();
    httpMock.expectOne(`${testConfig.apiBaseUrl}/api/about`).flush({});
    service.summary().subscribe();
    httpMock.expectOne(`${testConfig.apiBaseUrl}/api/summary`).flush(summary);
  });

  describe('searchQueryParams', () => {
    it('puts the trimmed text in the catalogue query', () => {
      expect(service.searchQueryParams('  cancer  ')).toEqual({ q: 'cancer' });
    });

    it('asks for the whole catalogue when there is no text', () => {
      expect(service.searchQueryParams('   ')).toEqual({});
    });
  });

  describe('typeLinks', () => {
    it('names each type as the catalogue does and narrows the catalogue to it', () => {
      expect(service.typeLinks(summary)).toEqual([
        { iri: DATASET, label: 'Dataset', count: 128, queryParams: { type: DATASET } },
        { iri: CATALOG, label: 'Catalog', count: 12, queryParams: { type: CATALOG } },
      ]);
    });

    it('is empty when nothing is published yet', () => {
      expect(service.typeLinks({ resource_types: [], schema_count: 0 })).toEqual([]);
    });
  });

  it('links the own-records view of the catalogue', () => {
    expect(service.ownRecordsQueryParams).toEqual({ mine: 'true' });
  });

  describe('developerLinks', () => {
    it('points at this API, not at a placeholder host', () => {
      const links = service.developerLinks();

      expect(links.sparqlEndpoint).toBe(`${testConfig.apiBaseUrl}/api/search/sparql`);
      expect(links.openApiDocument).toBe(`${testConfig.apiBaseUrl}/api/openapi.json`);
      expect(links.example).toContain(links.sparqlEndpoint);
      expect(links.example).toContain(SparqlMediaType.resultsJson);
      expect(links.example).toContain(DATASET);
      expect(links.example).toContain('LIMIT 10');
    });
  });
});
