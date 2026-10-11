import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import type { SchemaLink } from '../resource.model';
import { ResourceSchemaLink } from './resource-schema-link';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourceId = '22222222-2222-2222-2222-222222222222';
const schemaUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}`;
const validateUrl = `${environment.apiBaseUrl}/api/resources/validate`;
const linkUrl = `${environment.apiBaseUrl}/api/resources/${resourceId}/schema-links/${schemaId}`;

const link: SchemaLink = {
  schema_id: schemaId,
  metadata_schema_version_id: 'v1',
  version: '1.0.0',
  label: 'Thing',
};

function schemaSummary(version: string): unknown {
  return {
    id: schemaId,
    label: 'Thing',
    version,
    target_classes: [],
    abstract_schema: false,
    created_at: '2026-01-01T00:00:00Z',
    resource_count: 1,
  };
}

describe('ResourceSchemaLink', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceSchemaLink],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  function createComponent(rdfDocument?: string): { nativeElement: HTMLElement } {
    const fixture = TestBed.createComponent(ResourceSchemaLink);
    fixture.componentRef.setInput('resourceId', resourceId);
    fixture.componentRef.setInput('link', link);
    fixture.componentRef.setInput('canEdit', true);
    if (rdfDocument !== undefined) {
      fixture.componentRef.setInput('rdfDocument', rdfDocument);
    }
    fixture.detectChanges();
    return fixture;
  }

  it('shows nothing extra when the linked version is already the latest', async () => {
    const fixture = createComponent('<urn:thing> a <urn:Thing> .');

    httpMock.expectOne(schemaUrl).flush(schemaSummary('1.0.0'));
    await fixture.whenStable();
    fixture.detectChanges();

    httpMock.expectNone(validateUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('now available');
  });

  it('offers to upgrade when a newer version exists and the resource still conforms', async () => {
    const fixture = createComponent('<urn:thing> a <urn:Thing> .');

    httpMock.expectOne(schemaUrl).flush(schemaSummary('2.0.0'));
    // The conformance check's `params` reads `newerVersionAvailable()`, so it only fires through
    // Angular's real microtask-scheduled effect queue once that resource's value settles - not
    // synchronously here. This app has no zone.js (see `schema-versions.spec.ts`'s identical
    // note), so a real microtask turn is the minimal primitive needed before the dependent
    // request is actually dispatched.
    await Promise.resolve();
    fixture.detectChanges();

    const request = httpMock.expectOne(
      (candidate) =>
        candidate.url === validateUrl && candidate.params.get('schema_ids') === schemaId,
    );
    request.flush([
      { schema_id: schemaId, conforms: true, report: { conforms: true, violations: [] } },
    ]);

    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Version 2.0.0');
    expect(text).toContain('still conforms');

    const upgradeButton = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((button) => button.textContent?.includes('Upgrade'));
    upgradeButton?.click();

    httpMock.expectOne(linkUrl).flush(null, { status: 201, statusText: 'Created' });
    await fixture.whenStable();
  });

  it('shows why the resource no longer conforms, without an upgrade option', async () => {
    const fixture = createComponent('<urn:thing> a <urn:Thing> .');

    httpMock.expectOne(schemaUrl).flush(schemaSummary('2.0.0'));
    await Promise.resolve();
    fixture.detectChanges();

    httpMock
      .expectOne((candidate) => candidate.url === validateUrl)
      .flush([
        {
          schema_id: schemaId,
          conforms: false,
          report: {
            conforms: false,
            violations: [{ focus_node: 'urn:thing', message: 'Missing required title' }],
          },
        },
      ]);

    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('no longer conforms');
    expect(text).toContain('Missing required title');
    expect(
      Array.from(fixture.nativeElement.querySelectorAll('button')).some(
        (button) => button.textContent?.includes('Upgrade') ?? false,
      ),
    ).toBe(false);
  });

  it('waits for the RDF document to load before checking conformance', async () => {
    const fixture = createComponent();

    httpMock.expectOne(schemaUrl).flush(schemaSummary('2.0.0'));
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectNone(validateUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Version 2.0.0');
  });
});
