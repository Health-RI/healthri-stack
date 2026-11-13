import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import type { MetadataSchemaPage, MetadataSchemaSummary } from './schema.model';
import { SchemaService } from './schema.service';

const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const schemaId = '11111111-1111-1111-1111-111111111111';
const MAX_IDS = 100;

function summary(id: string, label: string): MetadataSchemaSummary {
  return {
    id,
    label,
    version: '1.0.0',
    abstract_schema: false,
    resource_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    target_classes: [],
    extend_schema_ids: [],
  };
}

function page(items: MetadataSchemaSummary[]): MetadataSchemaPage {
  return { items, total: items.length, page: 1, page_size: 25 };
}

describe('SchemaService', () => {
  let service: SchemaService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SchemaService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /** Subscribes to `source`, answers its one request to `url` with `body`, and returns that request. */
  function answer<T>(
    source: { subscribe: (next: (value: T) => void) => unknown },
    url: string,
    body: unknown,
  ) {
    source.subscribe(() => undefined);
    const request = httpMock.expectOne((candidate) => candidate.url === url);
    request.flush(body);
    return request.request;
  }

  describe('list', () => {
    it('sends no parameters when no query is given, leaving the choice to the server', () => {
      const request = answer(service.list(), schemasUrl, page([]));

      expect(request.params.keys()).toEqual([]);
    });

    it('sends each given value under the name the server knows it by', () => {
      const request = answer(
        service.list({ text: 'dcat', sort: 'resources', direction: 'desc', page: 3, pageSize: 50 }),
        schemasUrl,
        page([]),
      );

      expect(request.params.get('q')).toBe('dcat');
      expect(request.params.get('sort')).toBe('resources');
      expect(request.params.get('direction')).toBe('desc');
      expect(request.params.get('page')).toBe('3');
      expect(request.params.get('page_size')).toBe('50');
    });

    it('trims the text before sending it as q', () => {
      const request = answer(service.list({ text: '  dcat  ' }), schemasUrl, page([]));

      expect(request.params.get('q')).toBe('dcat');
    });

    it('leaves out text that is empty or only whitespace', () => {
      const request = answer(service.list({ text: '   ', page: 2 }), schemasUrl, page([]));

      expect(request.params.has('q')).toBe(false);
      expect(request.params.keys()).toEqual(['page']);
    });

    it('returns the page the server answered with', () => {
      const body = page([summary(schemaId, 'Dataset')]);
      let received: MetadataSchemaPage | undefined;

      service.list().subscribe((value) => {
        received = value;
      });
      httpMock.expectOne(schemasUrl).flush(body);

      expect(received).toEqual(body);
    });
  });

  describe('find', () => {
    it('makes no request and returns nothing for no ids', () => {
      let received: MetadataSchemaSummary[] | undefined;

      service.find([]).subscribe((value) => {
        received = value;
      });

      httpMock.expectNone(schemasUrl);
      expect(received).toEqual([]);
    });

    it('asks for the ids comma-joined, on one page big enough to hold them all', () => {
      const other = '22222222-2222-2222-2222-222222222222';
      const request = answer(service.find([schemaId, other]), schemasUrl, page([]));

      expect(request.params.get('ids')).toBe(`${schemaId},${other}`);
      expect(request.params.get('page_size')).toBe(String(MAX_IDS));
    });

    it('asks for no more ids than the server accepts', () => {
      const ids = Array.from({ length: MAX_IDS + 5 }, (_, index) => `id-${String(index)}`);
      const request = answer(service.find(ids), schemasUrl, page([]));

      expect(request.params.get('ids')?.split(',')).toHaveLength(MAX_IDS);
    });

    it("returns the page's items, not the page", () => {
      const items = [summary(schemaId, 'Dataset')];
      let received: MetadataSchemaSummary[] | undefined;

      service.find([schemaId]).subscribe((value) => {
        received = value;
      });
      httpMock.expectOne((request) => request.url === schemasUrl).flush(page(items));

      expect(received).toEqual(items);
    });
  });

  describe('listVersions', () => {
    const versionsUrl = `${schemasUrl}/${schemaId}/versions`;

    it("asks for the schema's own versions, with no parameters when no query is given", () => {
      const request = answer(service.listVersions(schemaId), versionsUrl, page([]));

      expect(request.params.keys()).toEqual([]);
    });

    it('sends the page and its size', () => {
      const request = answer(
        service.listVersions(schemaId, { page: 2, pageSize: 10 }),
        versionsUrl,
        page([]),
      );

      expect(request.params.get('page')).toBe('2');
      expect(request.params.get('page_size')).toBe('10');
    });

    it('leaves out a parameter that is not given', () => {
      const request = answer(service.listVersions(schemaId, { page: 2 }), versionsUrl, page([]));

      expect(request.params.has('page_size')).toBe(false);
    });
  });
});
