import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { RdfMediaType } from '../../core/rdf-media-type';
import { ResourceDetail } from './resource-detail';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourceId = '22222222-2222-2222-2222-222222222222';
const resourceUrl = `${environment.apiBaseUrl}/api/resources/${resourceId}`;
const meUrl = `${environment.apiBaseUrl}/api/me`;

describe('ResourceDetail', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceDetail],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  function flushSummary(owner = 'alice'): void {
    httpMock
      .expectOne((request) => request.url === resourceUrl && !request.headers.has('Accept'))
      .flush({
        id: resourceId,
        metadata_schema_version_id: '33333333-3333-3333-3333-333333333333',
        owner_subject: owner,
        created_at: '2026-01-01T00:00:00Z',
      });
  }

  function flushRdfDocument(): void {
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('<https://example.org/dataset> a <http://www.w3.org/ns/dcat#Dataset> .');
  }

  function flushMe(sub: string, roles: string[] = []): void {
    httpMock
      .expectOne(meUrl)
      .flush({ sub, preferred_username: sub, email: null, roles });
  }

  it('renders the resource summary and its negotiated RDF document', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary();
    flushRdfDocument();
    flushMe('someone-else');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('alice');
    expect(compiled.textContent).toContain('dcat#Dataset');
  });

  it('renders an empty RDF document instead of hanging on "Loading RDF document…"', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary();
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('');
    flushMe('someone-else');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).not.toContain('Loading RDF document');
    expect(compiled.querySelector('pre')).toBeTruthy();
  });

  it('shows an Edit link for the resource owner', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary('the-owner');
    flushRdfDocument();
    flushMe('the-owner');

    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        `a[href="/schemas/${schemaId}/resources/${resourceId}/edit"]`,
      ),
    ).toBeTruthy();
  });

  it('shows an Edit link for an admin who does not own the resource', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary('someone-else');
    flushRdfDocument();
    flushMe('an-admin', ['admin']);

    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        `a[href="/schemas/${schemaId}/resources/${resourceId}/edit"]`,
      ),
    ).toBeTruthy();
  });

  it('hides the Edit link for a non-owner, non-admin', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary('someone-else');
    flushRdfDocument();
    flushMe('a-regular-user');

    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        `a[href="/schemas/${schemaId}/resources/${resourceId}/edit"]`,
      ),
    ).toBeFalsy();
  });

  it('shows an error banner when the summary request fails', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === resourceUrl && !request.headers.has('Accept'))
      .flush('boom', { status: 404, statusText: 'Not Found' });
    httpMock
      .expectOne(
        (request) =>
          request.url === resourceUrl && request.headers.get('Accept') === RdfMediaType.turtle,
      )
      .flush('boom', { status: 404, statusText: 'Not Found' });
    flushMe('someone');

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to load this resource.');
  });
});
