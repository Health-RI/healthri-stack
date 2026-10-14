import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FilterOperator, createEmptyFilterRow } from '@health-ri/search-builder';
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

  describe('filtersFrom', () => {
    const row = (patch: Partial<ReturnType<typeof createEmptyFilterRow>>) => ({
      ...createEmptyFilterRow(),
      ...patch,
    });

    it('turns complete rows into filters, trimmed, and leaves out the rest', () => {
      const filters = service.filtersFrom([
        row({ fieldPath: 'urn:title', operator: FilterOperator.Contains, value: ' cohort ' }),
        row({ fieldPath: 'urn:half-done', operator: FilterOperator.Equals }),
        createEmptyFilterRow(),
      ]);

      expect(filters).toEqual([
        { field_path: 'urn:title', operator: 'contains', value: 'cohort', value_to: null },
      ]);
    });

    it('sends the upper value only for between', () => {
      const [between] = service.filtersFrom([
        row({
          fieldPath: 'urn:issued',
          operator: FilterOperator.Between,
          value: '2024-01-01',
          valueTo: ' 2024-12-31 ',
        }),
      ]);
      const [after] = service.filtersFrom([
        row({
          fieldPath: 'urn:issued',
          operator: FilterOperator.After,
          value: '2024-01-01',
          valueTo: 'left over from before',
        }),
      ]);

      expect(between.value_to).toBe('2024-12-31');
      expect(after.value_to).toBeNull();
    });
  });

  it('posts the filters as a structured search', () => {
    const httpMock = TestBed.inject(HttpTestingController);
    const filter = { field_path: 'urn:title', operator: 'equals' as const, value: 'x' };

    service.search([filter]).subscribe();

    const request = httpMock.expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/search`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ filters: [filter] });
    httpMock.verify();
  });

  it('lists each FAIR Data Point the results were found at once, by label', () => {
    const origins = service.origins([
      result('urn:1', origin('beta'), origin('alpha')),
      result('urn:2', origin('alpha')),
    ]);

    expect(origins.map((o) => o.label)).toEqual(['alpha', 'beta']);
  });

  it('shows a result unless every FDP it was found at is hidden', () => {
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
