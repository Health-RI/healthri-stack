import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaVersions } from './schema-versions';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const versionsUrl = `${schemasUrl}/${schemaId}/versions`;
const draftUrl = `${schemasUrl}/${schemaId}/draft`;
const compatibilityUrl = `${draftUrl}/compatibility`;

function setNewVersion(fixture: { nativeElement: HTMLElement }, value: string): void {
  const input = fixture.nativeElement.querySelector('input[type="text"]') as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function clickButton(fixture: { nativeElement: HTMLElement }, name: string): void {
  const buttons = Array.from(
    fixture.nativeElement.querySelectorAll('button'),
  ) as HTMLButtonElement[];
  const button = buttons.find((candidate) => candidate.textContent?.trim() === name);
  button?.click();
}

describe('SchemaVersions', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaVersions],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('prompts to start a draft when none is open, without checking compatibility', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(versionsUrl).flush([]);
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });

    await fixture.whenStable();
    fixture.detectChanges();

    httpMock.expectNone(compatibilityUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'No draft is currently open for this schema.',
    );
  });

  it('shows the compatibility report and releases a new version', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(versionsUrl).flush([
      {
        id: '22222222-2222-2222-2222-222222222222',
        schema_id: schemaId,
        version: '1.0.0',
        label: 'Base',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        content_hash: 'sha256:abc123',
        abstract_schema: false,
        latest: true,
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Base',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((request) => request.url === draftUrl).flush('[] a <urn:Thing> .');
    // `compatibility`'s params read `existingDraft.value()`, so it only re-fires through
    // Angular's real microtask-scheduled effect queue once that value settles - not
    // synchronously here. This app has no zone.js (confirmed: no dependency, no polyfill, and
    // `fakeAsync`/`tick()` fail outright with "zone-testing.js... could not be found"), so
    // `TestBed.tick()` (checked first - it only flushes template/view-rendering effects, not
    // this) and `await fixture.whenStable()` (checked first too - it deadlocks: the compatibility
    // request registers as a pending task *during* the wait, and whenStable() then also waits on
    // that, which we can only flush *after* the await returns) are both unusable here. A real
    // microtask turn is the correct, minimal primitive for this - see the
    // `angular-keycloak-app` skill's testing gotcha note for the general pattern.
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectOne(compatibilityUrl).flush({
      checked_against_version_id: '22222222-2222-2222-2222-222222222222',
      total_checked: 2,
      still_conforming: 1,
      regressions: [
        {
          resource_id: '33333333-3333-3333-3333-333333333333',
          resource_title: 'Cohort A',
          violations: [],
        },
      ],
      diff: { added: ['<urn:a> <urn:p> "new" .'], removed: ['<urn:a> <urn:p> "old" .'] },
    });

    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('1 of 2 existing resources would still conform');
    expect(text).toContain('1 record would stop conforming');
    expect(text).toContain('Cohort A');
    expect(text).toContain('Releasing changes no record');
    expect(text).toContain('Changes since the current latest version');
    expect(text).toContain('"new"');
    expect(text).toContain('"old"');

    const editDraftLink = fixture.nativeElement.querySelector(
      `a[href="/schemas/${schemaId}/draft"]`,
    );
    expect(editDraftLink?.textContent?.trim()).toBe('Edit draft');

    setNewVersion(fixture, '1.1.0');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');

    const releaseRequest = httpMock.expectOne(versionsUrl);
    expect(releaseRequest.request.method).toBe('POST');
    expect(releaseRequest.request.body).toEqual({ version: '1.1.0' });
    releaseRequest.flush(
      { id: '44444444-4444-4444-4444-444444444444', version: '1.1.0' },
      { status: 201, statusText: 'Created' },
    );

    // A microtask tick is needed before the reload's own HTTP requests are dispatched (same
    // note as `schema-draft-editor.spec.ts`).
    await Promise.resolve();
    fixture.detectChanges();

    // Reloads both the versions list and the draft (now released, so gone).
    httpMock.expectOne(versionsUrl).flush([]);
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });

    await fixture.whenStable();
  });

  it('rejects an empty version string client-side, without any request', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(versionsUrl).flush([]);
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Base',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((request) => request.url === draftUrl).flush('[] a <urn:Thing> .');
    // Not `await fixture.whenStable()` here - see the identical note in the earlier test. A
    // microtask tick is still needed before the dependent compatibility resource's own HTTP
    // request is actually dispatched.
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectOne(compatibilityUrl).flush({
      checked_against_version_id: null,
      total_checked: 0,
      still_conforming: 0,
      regressions: [],
    });
    await fixture.whenStable();
    fixture.detectChanges();

    clickButton(fixture, 'Release version');
    fixture.detectChanges();

    httpMock.expectNone(versionsUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Enter a version number before releasing.',
    );
  });

  it("shows the server's own error message for an invalid version", async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(versionsUrl).flush([]);
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Base',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    httpMock.expectOne((request) => request.url === draftUrl).flush('[] a <urn:Thing> .');
    // Not `await fixture.whenStable()` here - see the identical note in the earlier test. A
    // microtask tick is still needed before the dependent compatibility resource's own HTTP
    // request is actually dispatched.
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectOne(compatibilityUrl).flush({
      checked_against_version_id: null,
      total_checked: 0,
      still_conforming: 0,
      regressions: [],
    });
    await fixture.whenStable();
    fixture.detectChanges();

    setNewVersion(fixture, 'not-a-version');
    fixture.detectChanges();
    clickButton(fixture, 'Release version');

    httpMock
      .expectOne(versionsUrl)
      .flush(
        { error: 'invalid request: invalid version: unexpected character' },
        { status: 400, statusText: 'Bad Request' },
      );

    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'invalid request: invalid version: unexpected character',
    );
  });
});
