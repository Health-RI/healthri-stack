import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { DEFAULT_PAGE_SIZE } from '../../core/list-paging';
import { AuditLog } from './audit-log';
import type { AuditEntry, AuditLogPage } from './audit-log.model';

const auditLogUrl = `${environment.apiBaseUrl}/api/audit-log`;

const deletedEdit: AuditEntry = {
  id: 7,
  occurred_at: '2026-01-02T10:00:00Z',
  person: 'jdevries',
  action: 'resource_updated',
  outcome: 'done',
  record_kind: 'resource',
  record_id: '00000000-0000-0000-0000-000000000007',
  record_name: 'Old cohort',
  record_exists: false,
  changed_fields: ['http://purl.org/dc/terms/title', 'http://www.w3.org/ns/dcat#keyword'],
};

describe('AuditLog', () => {
  let httpMock: HttpTestingController;

  async function render(items: AuditEntry[]): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [AuditLog],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'admin/audit-log', component: AuditLog }]),
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/admin/audit-log');
    const fixture = TestBed.createComponent(AuditLog);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const body: AuditLogPage = {
      items,
      total: items.length,
      page: 1,
      page_size: DEFAULT_PAGE_SIZE,
    };
    httpMock.expectOne((request) => request.url === auditLogUrl).flush(body);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('shows who did what to which record, and which fields changed', async () => {
    const page = await render([deletedEdit]);
    const row = page.querySelector('tbody tr');

    expect(row?.textContent).toContain('jdevries');
    expect(row?.textContent).toContain('Record updated');
    expect(row?.textContent).toContain('Old cohort');
    expect(row?.textContent).toContain('deleted');
    expect(row?.querySelector('a')).toBeNull();
    expect(row?.textContent).toContain('title');
    expect(row?.textContent).toContain('keyword');
  });

  it('says so when nothing matches', async () => {
    const page = await render([]);

    expect(page.textContent).toContain('No changes match these filters.');
    expect(page.querySelector('table')).toBeNull();
  });
});
