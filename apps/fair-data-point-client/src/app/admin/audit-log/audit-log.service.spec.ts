import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { DEFAULT_PAGE_SIZE } from '../../core/list-paging';
import type { AuditEntry, AuditLogPage } from './audit-log.model';
import { AuditLogService, EMPTY_FILTERS } from './audit-log.service';

const auditLogUrl = `${environment.apiBaseUrl}/api/audit-log`;

function entry(overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: 1,
    occurred_at: '2026-01-01T10:00:00Z',
    person: 'jo',
    action: 'resource_updated',
    outcome: 'done',
    record_kind: 'resource',
    record_id: '00000000-0000-0000-0000-000000000001',
    record_name: 'A dataset',
    record_exists: true,
    changed_fields: [],
    ...overrides,
  };
}

function page(items: AuditEntry[]): AuditLogPage {
  return { items, total: items.length, page: 1, page_size: DEFAULT_PAGE_SIZE };
}

// A bare injected service never resolves its resources: they need a component's change detection.
@Component({ templateUrl: './audit-log-service-test-host.html' })
class TestHost {
  readonly service = inject(AuditLogService);
}

describe('AuditLogService', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<TestHost>>;
  let service: AuditLogService;
  let httpMock: HttpTestingController;

  async function start(url: string): Promise<void> {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'admin/audit-log', component: TestHost }]),
      ],
    });
    await TestBed.inject(Router).navigateByUrl(url);
    fixture = TestBed.createComponent(TestHost);
    service = fixture.componentInstance.service;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  async function answer(body: AuditLogPage) {
    const request = httpMock.expectOne((r) => r.url === auditLogUrl);
    request.flush(body);
    await Promise.resolve();
    fixture.detectChanges();
    return request.request;
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('asks for the first page with no filters when the URL says nothing', async () => {
    await start('/admin/audit-log');

    const request = await answer(page([entry()]));

    expect(request.params.keys().sort()).toEqual(['page', 'page_size']);
    expect(request.params.get('page')).toBe('1');
    expect(request.params.get('page_size')).toBe(String(DEFAULT_PAGE_SIZE));
    expect(service.entries()).toHaveLength(1);
  });

  it('turns the filters in the URL into the request', async () => {
    await start(
      '/admin/audit-log?person=jo&action=resource_updated&kind=schema&from=2026-01-01&to=2026-01-31&page=2',
    );

    const request = await answer(page([]));

    expect(request.params.get('person')).toBe('jo');
    expect(request.params.get('action')).toBe('resource_updated');
    expect(request.params.get('record_kind')).toBe('schema');
    expect(request.params.get('from')).toBe('2026-01-01');
    expect(request.params.get('to')).toBe('2026-01-31');
    expect(request.params.get('page')).toBe('2');
  });

  it('ignores an action or kind the log does not have', async () => {
    await start('/admin/audit-log?action=resource_exploded&kind=planet');

    const request = await answer(page([]));

    expect(request.params.has('action')).toBe(false);
    expect(request.params.has('record_kind')).toBe(false);
    expect(service.filters()).toEqual(EMPTY_FILTERS);
  });

  it('keeps only the filters that are set in the URL it builds', async () => {
    await start('/admin/audit-log');
    await answer(page([]));

    expect(
      service.queryParams(
        { ...EMPTY_FILTERS, person: ' jo ', action: 'schema_created' },
        { page: 1, pageSize: DEFAULT_PAGE_SIZE },
      ),
    ).toEqual({
      person: 'jo',
      action: 'schema_created',
      kind: undefined,
      from: undefined,
      to: undefined,
      page: undefined,
      per_page: undefined,
    });
  });

  it('links to a record that still exists, and says when one was deleted', async () => {
    await start('/admin/audit-log');
    await answer(page([]));

    expect(service.recordLink(entry())).toEqual(['/resources', entry().record_id]);
    expect(service.recordLink(entry({ record_kind: 'schema' }))).toEqual([
      '/schemas',
      entry().record_id,
    ]);
    expect(service.recordLink(entry({ record_exists: false }))).toBeNull();
    expect(service.isDeleted(entry({ record_exists: false }))).toBe(true);
    // A refused attempt to create something never made a record, so nothing was deleted.
    expect(service.isDeleted(entry({ record_exists: false, outcome: 'refused' }))).toBe(false);
    expect(service.isRefused(entry({ outcome: 'refused' }))).toBe(true);
    expect(service.isRefused(entry())).toBe(false);
  });
});
