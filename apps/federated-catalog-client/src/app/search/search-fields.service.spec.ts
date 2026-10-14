import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { deriveWidget } from '@health-ri/shacl-form';
import { ConfigService } from '../core/config.service';
import type { FieldPropertyShape, SearchFieldsResponse } from './search-fields.model';
import { SearchFieldsService } from './search-fields.service';

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const ALPHA = '00000000-0000-0000-0000-000000000001';

const title: FieldPropertyShape = {
  path: 'http://purl.org/dc/terms/title',
  name: 'Title',
  datatype: XSD_STRING,
  node_kind: null,
  in: null,
};

const response: SearchFieldsResponse = {
  fields: [
    {
      path: title.path,
      representative_shape: title,
      origins: [{ source_id: ALPHA, label: 'Alpha', shape: title }],
      has_datatype_conflict: false,
    },
    {
      path: 'urn:size',
      representative_shape: { path: 'urn:size', name: 'Size' },
      origins: [
        { source_id: ALPHA, label: 'Alpha', shape: { path: 'urn:size', datatype: 'urn:int' } },
      ],
      has_datatype_conflict: true,
    },
  ],
  sources: [
    { id: ALPHA, label: 'Alpha', status: 'answered' },
    { id: '00000000-0000-0000-0000-000000000002', label: 'Down', status: 'failed' },
  ],
};

describe('SearchFieldsService', () => {
  let service: SearchFieldsService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SearchFieldsService);
  });

  it('hands the merged fields to the search builder in its own shape', () => {
    const { fields } = service.toSearchFields(response);

    expect(fields[0]).toMatchObject({
      path: title.path,
      hasDatatypeConflict: false,
      origins: [{ schemaId: ALPHA, schemaLabel: 'Alpha' }],
      representativeShape: { name: 'Title', datatype: XSD_STRING, nodeKind: null, in: null },
    });
    // The shape is complete enough for the search builder to derive an input from it.
    expect(deriveWidget(fields[0].representativeShape)).toBe('text');
  });

  it('turns the omitted parts of a shape into nulls', () => {
    const { fields } = service.toSearchFields(response);

    expect(fields[1].hasDatatypeConflict).toBe(true);
    expect(fields[1].representativeShape).toMatchObject({
      datatype: null,
      nodeKind: null,
      in: null,
    });
  });

  it('passes along how each source fared, including one that answered nothing', () => {
    const { sources } = service.toSearchFields(response);

    expect(sources.map((source) => source.status)).toEqual(['answered', 'failed']);
  });

  it('loads the fields from the catalog', () => {
    const httpMock = TestBed.inject(HttpTestingController);
    let loaded: unknown;
    service.load().subscribe((value) => (loaded = value));

    httpMock
      .expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/search/fields`)
      .flush(response);

    expect(loaded).toMatchObject({ fields: [{ path: title.path }, { path: 'urn:size' }] });
    httpMock.verify();
  });
});
