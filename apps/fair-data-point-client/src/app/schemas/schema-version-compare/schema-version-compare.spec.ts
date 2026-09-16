import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaVersionCompare } from './schema-version-compare';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;
const versionsUrl = `${schemasUrl}/${schemaId}/versions`;
const diffUrl = `${environment.apiBaseUrl}/api/schema-version-diff`;

function versionSummary(id: string, version: string): unknown {
  return {
    id,
    schema_id: schemaId,
    version,
    label: 'Base',
    target_classes: [],
    content_hash: `sha256:${id}`,
    abstract_schema: false,
    latest: version === '2.0.1',
    created_at: '2026-01-01T00:00:00Z',
  };
}

describe('SchemaVersionCompare', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaVersionCompare],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('defaults to comparing the two most recent versions and renders the diff', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne(versionsUrl)
      .flush([
        versionSummary('aaaaaaaa-0000-0000-0000-000000000000', '1.0.0'),
        versionSummary('bbbbbbbb-0000-0000-0000-000000000000', '2.0.0'),
        versionSummary('cccccccc-0000-0000-0000-000000000000', '2.0.1'),
      ]);

    // Not `await fixture.whenStable()` between these steps - the two getVersion requests below
    // are only dispatched once the versions list settles, and `whenStable()` would wait forever
    // for HTTP mocks that only this test's own next line can flush. A microtask tick is the
    // correct, minimal primitive here - see `schema-versions.spec.ts`'s identical note.
    await Promise.resolve();
    fixture.detectChanges();

    // Defaults to the two most recent (2.0.0 -> 2.0.1), not the oldest.
    httpMock
      .expectOne(`${versionsUrl}/2.0.0`)
      .flush(versionSummary('bbbbbbbb-0000-0000-0000-000000000000', '2.0.0'));
    httpMock
      .expectOne(`${versionsUrl}/2.0.1`)
      .flush(versionSummary('cccccccc-0000-0000-0000-000000000000', '2.0.1'));

    await Promise.resolve();
    fixture.detectChanges();

    const diffRequest = httpMock.expectOne(
      (request) =>
        request.url === diffUrl &&
        request.params.get('from') === 'bbbbbbbb-0000-0000-0000-000000000000' &&
        request.params.get('to') === 'cccccccc-0000-0000-0000-000000000000',
    );
    diffRequest.flush({
      added: ['<urn:a> <urn:p> "new" .'],
      removed: ['<urn:a> <urn:p> "old" .'],
    });

    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('"new"');
    expect(text).toContain('"old"');
  });

  it('compares the versions given via from/to inputs instead of defaulting', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('from', '1.0.0');
    fixture.componentRef.setInput('to', '2.0.0');
    fixture.detectChanges();

    httpMock
      .expectOne(versionsUrl)
      .flush([
        versionSummary('aaaaaaaa-0000-0000-0000-000000000000', '1.0.0'),
        versionSummary('bbbbbbbb-0000-0000-0000-000000000000', '2.0.0'),
        versionSummary('cccccccc-0000-0000-0000-000000000000', '2.0.1'),
      ]);
    // Not `whenStable()` here - same reason as the previous test.
    await Promise.resolve();
    fixture.detectChanges();

    httpMock
      .expectOne(`${versionsUrl}/1.0.0`)
      .flush(versionSummary('aaaaaaaa-0000-0000-0000-000000000000', '1.0.0'));
    httpMock
      .expectOne(`${versionsUrl}/2.0.0`)
      .flush(versionSummary('bbbbbbbb-0000-0000-0000-000000000000', '2.0.0'));
    await Promise.resolve();
    fixture.detectChanges();

    httpMock
      .expectOne(
        (request) =>
          request.url === diffUrl &&
          request.params.get('from') === 'aaaaaaaa-0000-0000-0000-000000000000' &&
          request.params.get('to') === 'bbbbbbbb-0000-0000-0000-000000000000',
      )
      .flush({ added: [], removed: [] });

    await fixture.whenStable();
  });

  it('asks for at least two versions when only one has been released', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock
      .expectOne(versionsUrl)
      .flush([versionSummary('aaaaaaaa-0000-0000-0000-000000000000', '1.0.0')]);
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'At least two released versions are needed to compare.',
    );
    httpMock.expectNone(diffUrl);
  });
});
