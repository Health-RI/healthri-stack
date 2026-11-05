import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { FacetValues, FilterField, NumberBounds } from '@health-ri/search-builder';
import type { PropertyShape } from '@health-ri/shacl-form';
import { ConfigService } from '../core/config.service';
import type { FacetValuesResponse } from './catalog-search.model';
import { FACET_VALUES_LIMIT, FacetValuesService } from './facet-values.service';

const THEME = 'http://www.w3.org/ns/dcat#theme';
const shape: PropertyShape = {
  path: THEME,
  name: null,
  datatype: null,
  nodeKind: 'IRI',
  in: null,
  minCount: null,
  maxCount: null,
  order: null,
  editor: null,
};
const field: FilterField = {
  path: THEME,
  origins: [],
  representativeShape: shape,
  hasDatatypeConflict: false,
};

describe('FacetValuesService', () => {
  let service: FacetValuesService;
  let httpMock: HttpTestingController;
  let url: string;

  const answer = (patch: Partial<FacetValuesResponse>): FacetValuesResponse => ({
    values: [],
    complete: true,
    bounds: null,
    sources: [],
    ...patch,
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(FacetValuesService);
    httpMock = TestBed.inject(HttpTestingController);
    url = `${TestBed.inject(ConfigService).apiBaseUrl}/api/search/facet-values`;
  });

  afterEach(() => {
    httpMock.verify();
  });

  it("asks the catalog for a field's values, narrowed by the trimmed text", () => {
    let received: FacetValues | undefined;
    service.values(field, ' canc ').subscribe((values) => (received = values));

    const request = httpMock.expectOne(url);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      field_path: THEME,
      contains: 'canc',
      limit: FACET_VALUES_LIMIT,
    });
    request.flush(answer({ values: ['urn:cancer'], complete: false }));

    expect(received).toEqual({ values: ['urn:cancer'], complete: false });
  });

  it('asks for every value when there is no text to narrow by', () => {
    service.values(field, '  ').subscribe();

    expect(httpMock.expectOne(url).request.body).toEqual({
      field_path: THEME,
      contains: null,
      limit: FACET_VALUES_LIMIT,
    });
  });

  it("asks for a number field's bounds, none when the catalog has none", () => {
    const received: (NumberBounds | null)[] = [];
    service.bounds(field).subscribe((bounds) => received.push(bounds));
    httpMock.expectOne(url).flush(answer({ bounds: { min: 1, max: 120 } }));
    service.bounds(field).subscribe((bounds) => received.push(bounds));
    httpMock.expectOne(url).flush(answer({}));

    expect(received).toEqual([{ min: 1, max: 120 }, null]);
  });
});
