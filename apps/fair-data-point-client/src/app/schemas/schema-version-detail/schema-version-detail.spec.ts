import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { RdfMediaType } from '../../core/rdf-media-type';
import { SchemaVersionDetail } from './schema-version-detail';

const schemaId = '11111111-1111-1111-1111-111111111111';
const version = '1.0.0';
const versionUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}/versions/${version}`;

describe('SchemaVersionDetail', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaVersionDetail],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('renders the version summary and its negotiated SHACL document', async () => {
    const fixture = TestBed.createComponent(SchemaVersionDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('version', version);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === versionUrl && !request.headers.has('Accept'))
      .flush({
        id: '22222222-2222-2222-2222-222222222222',
        schema_id: schemaId,
        version,
        label: 'Dataset',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        content_hash: 'sha256:abc123',
        abstract_schema: false,
        latest: true,
        created_at: '2026-01-01T00:00:00Z',
      });
    httpMock
      .expectOne(
        (request) =>
          request.url === versionUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('@prefix sh: <http://www.w3.org/ns/shacl#> .');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('1.0.0');
    expect(compiled.textContent).toContain('Dataset');
    expect(compiled.textContent).toContain('latest');
    expect(compiled.textContent).toContain('sh:');
    expect(compiled.textContent).toContain('sha256:abc123');
  });

  it('collapses the diagram and raw Turtle sections by default, so a large schema does not dominate the page on load', async () => {
    const fixture = TestBed.createComponent(SchemaVersionDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('version', version);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === versionUrl && !request.headers.has('Accept'))
      .flush({
        id: '22222222-2222-2222-2222-222222222222',
        schema_id: schemaId,
        version,
        label: 'Dataset',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        content_hash: 'sha256:abc123',
        abstract_schema: false,
        latest: true,
        created_at: '2026-01-01T00:00:00Z',
      });
    httpMock
      .expectOne(
        (request) =>
          request.url === versionUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('@prefix sh: <http://www.w3.org/ns/shacl#> .');

    await fixture.whenStable();
    fixture.detectChanges();

    const sections: HTMLDetailsElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('details.schema-version-detail__section'),
    );
    expect(sections.length).toBe(2);
    for (const section of sections) {
      expect(section.open).toBe(false);
    }
  });

  it('renders an empty SHACL document instead of hanging on "Loading SHACL shape…"', async () => {
    const fixture = TestBed.createComponent(SchemaVersionDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('version', version);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === versionUrl && !request.headers.has('Accept'))
      .flush({
        id: '22222222-2222-2222-2222-222222222222',
        schema_id: schemaId,
        version,
        label: 'Dataset',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        content_hash: 'sha256:abc123',
        abstract_schema: false,
        latest: false,
        created_at: '2026-01-01T00:00:00Z',
      });
    httpMock
      .expectOne(
        (request) =>
          request.url === versionUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).not.toContain('Loading SHACL shape');
    expect(compiled.querySelector('pre')).toBeTruthy();
  });

  it('shows an error banner when the version does not exist', async () => {
    const fixture = TestBed.createComponent(SchemaVersionDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('version', version);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === versionUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 404, statusText: 'Not Found' });
    httpMock
      .expectOne(
        (request) =>
          request.url === versionUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('boom', { status: 404, statusText: 'Not Found' });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to load this schema version.');
  });
});
