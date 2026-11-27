import { SchemaPermissions } from '../schema-permissions';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { testConfig } from '../../../testing/test-config';
import { SchemaVersions } from './schema-versions';

const schemaId = '11111111-1111-1111-1111-111111111111';
const schemasUrl = `${testConfig.apiBaseUrl}/api/metadata-schemas`;
const versionsUrl = `${schemasUrl}/${schemaId}/versions`;
const draftUrl = `${schemasUrl}/${schemaId}/draft`;
const compatibilityUrl = `${draftUrl}/compatibility`;

function clickableNames(element: HTMLElement): (string | undefined)[] {
  return Array.from(element.querySelectorAll('button, a'), (item) => item.textContent?.trim());
}

function versionSummary(
  version: string,
  latest = false,
  releasedBy: string | null = null,
): Record<string, unknown> {
  return {
    id: `id-${version}`,
    schema_id: schemaId,
    version,
    label: 'Base',
    target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
    content_hash: `sha256:${version}`,
    abstract_schema: false,
    latest,
    released_by: releasedBy,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function versionPage(
  items: unknown[],
  paging: { total?: number; page?: number; pageSize?: number } = {},
): unknown {
  return {
    items,
    total: paging.total ?? items.length,
    page: paging.page ?? 1,
    page_size: paging.pageSize ?? 25,
  };
}

describe('SchemaVersions', () => {
  let httpMock: HttpTestingController;
  const canChangeSchemas = signal(true);
  const canChange = (): boolean => canChangeSchemas();

  beforeEach(async () => {
    canChangeSchemas.set(true);
    await TestBed.configureTestingModule({
      imports: [SchemaVersions],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SchemaPermissions, useValue: { canChange } },
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /** The page of versions the component asks for (the list's GET, not the release's POST). */
  function expectVersionsRequest(): TestRequest {
    return httpMock.expectOne((request) => request.url === versionsUrl && request.method === 'GET');
  }

  it('prompts to start a draft when none is open, without checking compatibility', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage([]));
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });

    await fixture.whenStable();
    fixture.detectChanges();

    httpMock.expectNone(compatibilityUrl);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'No draft is currently open for this schema.',
    );
  });

  it('points to the open draft, where it is released, without checking compatibility', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage([versionSummary('1.0.0', true)]));
    httpMock.expectOne(draftUrl).flush({
      schema_id: schemaId,
      label: 'Base',
      abstract_schema: false,
      extend_schema_ids: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    await fixture.whenStable();
    fixture.detectChanges();

    httpMock.expectNone(compatibilityUrl);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('A draft is open for this schema.');
    const link = element.querySelector(`a[href="/schemas/${schemaId}/draft"]`);
    expect(link?.textContent?.trim()).toBe('Review and release the draft');
    expect(clickableNames(element)).not.toContain('Release version');
  });

  it('pages the versions: asks for the page the URL names and lists them in the server order', async () => {
    await TestBed.inject(Router).navigateByUrl('/?page=2');
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    const request = expectVersionsRequest();
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.params.get('page_size')).toBe('25');
    // Newest first, as the server gives them: the table must not re-sort them.
    request.flush(
      versionPage([versionSummary('1.2.0'), versionSummary('1.10.0'), versionSummary('1.1.0')], {
        total: 53,
        page: 2,
      }),
    );
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const listed = Array.from(element.querySelectorAll('tbody tr td:first-child a')).map((link) =>
      link.textContent?.trim(),
    );
    expect(listed).toEqual(['1.2.0', '1.10.0', '1.1.0']);
    expect(element.querySelector('nav[aria-label="Pages of versions"]')).not.toBeNull();
  });

  it('shows no pagination when every version fits on one page', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage([versionSummary('1.0.0', true)]));
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('nav[aria-label="Pages of versions"]')).toBeNull();
  });

  it('hides the release section from someone who may not change schemas, but still lists the versions', async () => {
    canChangeSchemas.set(false);
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(versionPage([versionSummary('1.0.0', true)]));
    await fixture.whenStable();
    // The draft is never asked for: for anyone else that endpoint answers 401 or 403, and a 401
    // would end in "Your session has ended" for a visitor who never had one.
    httpMock.expectNone(draftUrl);
    httpMock.expectNone(compatibilityUrl);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('tbody tr td:first-child a')?.textContent?.trim()).toBe('1.0.0');
    expect(element.textContent).not.toContain('Release a new version');
    expect(element.textContent).not.toContain('No draft is currently open');
    expect(clickableNames(element)).not.toContain('Release version');
    expect(element.querySelector(`a[href="/schemas/${schemaId}/draft"]`)).toBeNull();
  });

  it('shows who released each version, or Unknown when that was not recorded', async () => {
    const fixture = TestBed.createComponent(SchemaVersions);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    expectVersionsRequest().flush(
      versionPage([versionSummary('1.1.0', true, 'Ada Curator'), versionSummary('1.0.0')]),
    );
    httpMock.expectOne(draftUrl).flush('not found', { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const headers = Array.from(element.querySelectorAll('thead th'), (th) =>
      th.textContent?.trim(),
    );
    const column = headers.indexOf('Released by');
    expect(column).toBeGreaterThanOrEqual(0);
    const releasedBy = Array.from(element.querySelectorAll('tbody tr'), (row) =>
      Array.from(row.querySelectorAll('td')).at(column)?.textContent?.trim(),
    );
    expect(releasedBy).toEqual(['Ada Curator', 'Unknown']);
  });
});
