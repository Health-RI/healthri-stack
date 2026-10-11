import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { RdfMediaType } from '../../core/rdf-media-type';
import { SchemaDetail } from './schema-detail';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemaUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}`;

describe('SchemaDetail', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaDetail],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('renders the schema summary and its negotiated SHACL document', async () => {
    const fixture = TestBed.createComponent(SchemaDetail);
    fixture.componentRef.setInput('id', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === schemaUrl && !request.headers.has('Accept'))
      .flush({
        id: schemaId,
        label: 'Dataset',
        version: '1.0.0',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        abstract_schema: false,
        created_at: '2026-01-01T00:00:00Z',
        resource_count: 0,
      });
    httpMock
      .expectOne(
        (request) =>
          request.url === schemaUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('@prefix sh: <http://www.w3.org/ns/shacl#> .');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Dataset');
    expect(compiled.textContent).toContain('1.0.0');
    expect(compiled.textContent).toContain('sh:');
  });

  it('renders an empty SHACL document instead of hanging on "Loading SHACL shape…"', async () => {
    const fixture = TestBed.createComponent(SchemaDetail);
    fixture.componentRef.setInput('id', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === schemaUrl && !request.headers.has('Accept'))
      .flush({
        id: schemaId,
        label: 'Dataset',
        version: '1.0.0',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        abstract_schema: false,
        created_at: '2026-01-01T00:00:00Z',
        resource_count: 0,
      });
    httpMock
      .expectOne(
        (request) =>
          request.url === schemaUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).not.toContain('Loading SHACL shape');
    expect(compiled.querySelector('pre')).toBeTruthy();
  });

  it('shows an error banner when the summary request fails', async () => {
    const fixture = TestBed.createComponent(SchemaDetail);
    fixture.componentRef.setInput('id', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === schemaUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 404, statusText: 'Not Found' });
    httpMock
      .expectOne(
        (request) =>
          request.url === schemaUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('boom', { status: 404, statusText: 'Not Found' });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to load this metadata schema.');
  });
});
