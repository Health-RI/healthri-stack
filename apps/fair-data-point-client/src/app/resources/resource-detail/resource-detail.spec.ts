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
const schemaUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}`;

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
        owner_subject: owner,
        state: 'published',
        created_at: '2026-01-01T00:00:00Z',
        schema_links: [
          {
            schema_id: schemaId,
            metadata_schema_version_id: 'v1',
            version: '1.0.0',
            label: 'Thing',
          },
        ],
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
    httpMock.expectOne(meUrl).flush({ sub, preferred_username: sub, email: null, roles });
  }

  /**
   * `fdp-resource-schema-link` (rendered once per `schema_links` entry) fires its own
   * "does a newer version exist" request as soon as it mounts. Flushing it with the same version
   * as the link itself keeps these tests focused on `ResourceDetail`'s own behaviour — no newer
   * version means no further dependent conformance request either.
   */
  async function flushSchemaLinkLookup(fixture: { detectChanges(): void }): Promise<void> {
    // Mounting the child (and its own `rxResource`) only happens through Angular's real
    // microtask-scheduled effect queue once `resource`'s value settles, not synchronously within
    // `flushSummary` - same note as `schema-versions.spec.ts`'s dependent-resource case.
    await Promise.resolve();
    fixture.detectChanges();
    httpMock.expectOne(schemaUrl).flush({
      id: schemaId,
      label: 'Thing',
      version: '1.0.0',
      target_classes: [],
      abstract_schema: false,
      created_at: '2026-01-01T00:00:00Z',
      resource_count: 1,
    });
  }

  it('renders the resource summary and its negotiated RDF document', async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary();
    flushRdfDocument();
    flushMe('someone-else');
    await flushSchemaLinkLookup(fixture);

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
    await flushSchemaLinkLookup(fixture);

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
    await flushSchemaLinkLookup(fixture);

    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(`a[href="/resources/${resourceId}/edit"]`),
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
    await flushSchemaLinkLookup(fixture);

    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(`a[href="/resources/${resourceId}/edit"]`),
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
    await flushSchemaLinkLookup(fixture);

    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(`a[href="/resources/${resourceId}/edit"]`),
    ).toBeFalsy();
  });

  it("reloads the resource once a schema link's upgrade lands", async () => {
    const fixture = TestBed.createComponent(ResourceDetail);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('id', resourceId);
    fixture.detectChanges();

    flushSummary();
    flushRdfDocument();
    flushMe('alice');
    // A newer version, unlike `flushSchemaLinkLookup`'s default - so the child renders an
    // "Upgrade" button to click.
    await Promise.resolve();
    fixture.detectChanges();
    httpMock.expectOne(schemaUrl).flush({
      id: schemaId,
      label: 'Thing',
      version: '2.0.0',
      target_classes: [],
      abstract_schema: false,
      created_at: '2026-01-01T00:00:00Z',
      resource_count: 1,
    });
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne(
        (request) =>
          request.url === `${environment.apiBaseUrl}/api/resources/validate` &&
          request.params.get('schema_ids') === schemaId,
      )
      .flush([{ schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } }]);

    await fixture.whenStable();
    fixture.detectChanges();

    const upgradeButton = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((button) => button.textContent?.includes('Upgrade'));
    upgradeButton?.click();

    httpMock
      .expectOne(`${environment.apiBaseUrl}/api/resources/${resourceId}/schema-links/${schemaId}`)
      .flush(null, { status: 201, statusText: 'Created' });

    await Promise.resolve();
    fixture.detectChanges();

    // `resource.reload()` (called from the child's `(upgraded)` handler) re-fires the summary
    // request - same microtask-tick requirement as every other resource reload in this app. The
    // reloaded summary carries a *new* `schema_links` array (even though `flushSummary`'s fixture
    // data is unchanged), so the child re-mounts against a new `link` input and re-fires its own
    // latest-version lookup too - flushed back at the same (now current) v1.0.0 so the cascade
    // stops there instead of finding yet another "newer version" to chase.
    flushSummary();
    await flushSchemaLinkLookup(fixture);

    await fixture.whenStable();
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
