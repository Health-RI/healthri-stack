import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  EMPTY_FACET_SEARCH,
  type FilterField,
  setRange,
  toggleValue,
  withText,
} from '@health-ri/search-builder';
import type { PropertyShape } from '@health-ri/shacl-form';
import { ConfigService } from '../core/config.service';
import type { SearchResult } from './catalog-search.model';
import { CatalogSearchService } from './catalog-search.service';
import type { SourceReport } from './search-fields.model';

const origin = (label: string, baseUrl = `https://${label}.example`) => ({
  label,
  base_url: baseUrl,
});

const result = (iri: string, ...found: ReturnType<typeof origin>[]): SearchResult => ({
  iri,
  values: [],
  found_at: found,
});

const report = (
  label: string,
  status: SourceReport['status'],
  children: SourceReport[] = [],
): SourceReport => ({ id: label, label, status, children });

describe('CatalogSearchService', () => {
  let service: CatalogSearchService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CatalogSearchService);
  });

  describe('requestFor', () => {
    const XSD = 'http://www.w3.org/2001/XMLSchema#';
    const field = (path: string, overrides: Partial<PropertyShape> = {}): FilterField => {
      const shape: PropertyShape = {
        path,
        name: null,
        datatype: null,
        nodeKind: null,
        in: null,
        minCount: null,
        maxCount: null,
        order: null,
        editor: null,
        ...overrides,
      };
      return { path, origins: [], representativeShape: shape, hasDatatypeConflict: false };
    };
    const fields = [
      field('urn:theme', { nodeKind: 'IRI' }),
      field('urn:issued', { datatype: `${XSD}date` }),
    ];

    it('sends the text, trimmed, and every selection as a facet, open range ends as null', () => {
      let search = withText(EMPTY_FACET_SEARCH, ' cohort ');
      search = toggleValue(search, 'urn:theme', 'urn:a');
      search = toggleValue(search, 'urn:theme', 'urn:b');
      search = setRange(search, 'urn:issued', '2024-01-01', '');

      expect(service.requestFor(search, fields)).toEqual({
        text: 'cohort',
        facets: [
          { kind: 'values', field_path: 'urn:theme', values: ['urn:a', 'urn:b'] },
          { kind: 'range', field_path: 'urn:issued', from: '2024-01-01', to: null },
        ],
      });
    });

    it('sends no text when there is none', () => {
      expect(service.requestFor(withText(EMPTY_FACET_SEARCH, '  '), fields)).toEqual({
        text: null,
        facets: [],
      });
    });

    it('leaves out a selection on a field no source declares, or of the wrong kind', () => {
      let search = toggleValue(EMPTY_FACET_SEARCH, 'urn:gone', 'x');
      search = toggleValue(search, 'urn:issued', '2024-01-01');
      search = setRange(search, 'urn:theme', '1', '2');

      expect(service.requestFor(search, fields).facets).toEqual([]);
    });
  });

  it('posts a structured search', () => {
    const httpMock = TestBed.inject(HttpTestingController);
    const request = { text: 'x', facets: [] };

    service.search(request).subscribe();

    const sent = httpMock.expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/search`);
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual(request);
    httpMock.verify();
  });

  it('lists each Metadata Point the results were found at once, by label', () => {
    const origins = service.origins([
      result('urn:1', origin('beta'), origin('alpha')),
      result('urn:2', origin('alpha')),
    ]);

    expect(origins.map((o) => o.label)).toEqual(['alpha', 'beta']);
  });

  it('shows a result unless every Metadata Point it was found at is hidden', () => {
    const results = [
      result('urn:both', origin('alpha'), origin('beta')),
      result('urn:beta-only', origin('beta')),
    ];

    expect(service.visible(results, new Set()).map((r) => r.iri)).toEqual([
      'urn:both',
      'urn:beta-only',
    ]);
    expect(service.visible(results, new Set(['https://beta.example'])).map((r) => r.iri)).toEqual([
      'urn:both',
    ]);
  });

  it('finds the sources that did not answer, nested ones included', () => {
    const unanswered = service.unanswered([
      report('alpha', 'answered'),
      report('nested', 'answered', [report('down', 'timed_out'), report('beta', 'answered')]),
      report('broken', 'failed'),
    ]);

    expect(unanswered.map((r) => r.label)).toEqual(['down', 'broken']);
  });
});
