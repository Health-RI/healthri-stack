import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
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

const versionIds = new Map([
  ['0.5.0', '00000000-0000-0000-0000-000000000005'],
  ['1.0.0', 'aaaaaaaa-0000-0000-0000-000000000000'],
  ['2.0.0', 'bbbbbbbb-0000-0000-0000-000000000000'],
  ['2.0.1', 'cccccccc-0000-0000-0000-000000000000'],
]);

function idOf(version: string): string {
  const id = versionIds.get(version);
  if (id === undefined) {
    throw new Error(`No test id for version ${version}`);
  }
  return id;
}

/** A page of versions as the server gives it: newest first. */
function versionPage(versions: string[], total = versions.length): unknown {
  return {
    items: versions.map((version) => versionSummary(idOf(version), version)),
    total,
    page: 1,
    page_size: 100,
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

  /** The request for the newest versions (the list's GET, which carries a page size). */
  function expectVersionsRequest(): TestRequest {
    const request = httpMock.expectOne(
      (candidate) => candidate.url === versionsUrl && candidate.method === 'GET',
    );
    expect(request.request.params.get('page_size')).toBe('100');
    return request;
  }

  /** Answers the lookups of the two compared versions, then the diff between them. */
  async function flushComparison(
    fixture: { detectChanges: () => void },
    from: string,
    to: string,
  ): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
    httpMock.expectOne(`${versionsUrl}/${from}`).flush(versionSummary(idOf(from), from));
    httpMock.expectOne(`${versionsUrl}/${to}`).flush(versionSummary(idOf(to), to));
    await Promise.resolve();
    fixture.detectChanges();
    httpMock
      .expectOne(
        (request) =>
          request.url === diffUrl &&
          request.params.get('from') === idOf(from) &&
          request.params.get('to') === idOf(to),
      )
      .flush({ added: [], removed: [] });
  }

  it('defaults to comparing the two most recent versions and renders the diff', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage(['2.0.1', '2.0.0', '1.0.0']));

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

    expectVersionsRequest().flush(versionPage(['2.0.1', '2.0.0', '1.0.0']));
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

    expectVersionsRequest().flush(versionPage(['1.0.0']));
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'At least two released versions are needed to compare.',
    );
    httpMock.expectNone(diffUrl);
  });

  it('notes that older versions are not offered when the family has more than it lists', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage(['2.0.1', '2.0.0', '1.0.0'], 130));
    await flushComparison(fixture, '2.0.0', '2.0.1');
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'The 3 newest versions are offered.',
    );
  });

  it('gives no such note when every version is offered', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage(['2.0.1', '2.0.0', '1.0.0']));
    await flushComparison(fixture, '2.0.0', '2.0.1');
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('newest versions');
  });

  it('still offers and selects a from version from the URL that is not among those listed', async () => {
    const fixture = TestBed.createComponent(SchemaVersionCompare);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.componentRef.setInput('from', '0.5.0');
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage(['2.0.1', '2.0.0', '1.0.0'], 130));
    await flushComparison(fixture, '0.5.0', '2.0.1');
    await fixture.whenStable();
    fixture.detectChanges();

    const [from, to] = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('select'),
    ) as HTMLSelectElement[];
    expect(Array.from(from.options).map((option) => option.value)).toEqual([
      '2.0.1',
      '2.0.0',
      '1.0.0',
      '0.5.0',
    ]);
    expect(from.value).toBe('0.5.0');
    // The other picker is untouched: it offers only the listed versions and defaults to the newest.
    expect(Array.from(to.options).map((option) => option.value)).toEqual([
      '2.0.1',
      '2.0.0',
      '1.0.0',
    ]);
    expect(to.value).toBe('2.0.1');
  });
});
