import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../core/config.service';
import type { SearchSchemasResponse } from './search-fields.model';
import { SearchFieldsService } from './search-fields.service';

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const TARGET = 'urn:Thing';

const shapeDocument = (propertyShapes: string): string => `
  @prefix sh: <http://www.w3.org/ns/shacl#> .
  @prefix dct: <http://purl.org/dc/terms/> .
  @prefix xsd: <${XSD}> .
  <urn:shape> a sh:NodeShape ; sh:targetClass <${TARGET}> ; sh:property ${propertyShapes} .
`;

const titleAs = (datatype: string): string =>
  `[ sh:path dct:title ; sh:name "Title" ; sh:datatype ${datatype} ]`;

const response = (documents: Record<string, string>): SearchSchemasResponse => ({
  schemas: Object.entries(documents).map(([label, shacl_document], index) => ({
    source_id: `00000000-0000-0000-0000-00000000000${index}`,
    label,
    shacl_document,
    target_classes: [TARGET],
  })),
  sources: Object.keys(documents).map((label, index) => ({
    id: `00000000-0000-0000-0000-00000000000${index}`,
    label,
    status: 'answered',
  })),
});

describe('SearchFieldsService', () => {
  let service: SearchFieldsService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SearchFieldsService);
  });

  it('offers one field for a property several sources declare, remembering which', () => {
    const { fields } = service.merge(
      response({
        Alpha: shapeDocument(titleAs('xsd:string')),
        Beta: shapeDocument(titleAs('xsd:string')),
      }),
    );

    expect(fields).toHaveLength(1);
    expect(fields[0].path).toBe('http://purl.org/dc/terms/title');
    expect(fields[0].origins.map((origin) => origin.schemaLabel)).toEqual(['Alpha', 'Beta']);
    expect(fields[0].hasDatatypeConflict).toBe(false);
  });

  it('flags a property the sources declare differently instead of picking one', () => {
    const { fields } = service.merge(
      response({
        Alpha: shapeDocument(titleAs('xsd:string')),
        Beta: shapeDocument(titleAs('xsd:integer')),
      }),
    );

    expect(fields).toHaveLength(1);
    expect(fields[0].hasDatatypeConflict).toBe(true);
  });

  it('keeps the field of a source no other source shares', () => {
    const { fields } = service.merge(
      response({
        Alpha: shapeDocument(titleAs('xsd:string')),
        Beta: shapeDocument('[ sh:path <urn:size> ; sh:datatype xsd:integer ]'),
      }),
    );

    expect(fields.map((field) => field.path).sort()).toEqual([
      'http://purl.org/dc/terms/title',
      'urn:size',
    ]);
  });

  it('passes along how each source fared, including ones that gave no schemas', () => {
    const merged = service.merge({
      schemas: [],
      sources: [{ id: '00000000-0000-0000-0000-000000000001', label: 'Down', status: 'failed' }],
    });

    expect(merged.fields).toEqual([]);
    expect(merged.sources[0].status).toBe('failed');
  });

  it('loads and merges from the catalog', () => {
    const httpMock = TestBed.inject(HttpTestingController);
    let loaded: unknown;
    service.load().subscribe((value) => (loaded = value));

    httpMock
      .expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/search/schemas`)
      .flush(response({ Alpha: shapeDocument(titleAs('xsd:string')) }));

    expect(loaded).toMatchObject({ fields: [{ path: 'http://purl.org/dc/terms/title' }] });
    httpMock.verify();
  });
});
