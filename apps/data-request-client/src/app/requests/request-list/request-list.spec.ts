import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfigService } from '../../core/config.service';
import type { RequestSummary } from '../../core/request.model';
import { RequestList } from './request-list';

const draft: RequestSummary = {
  id: 'r1',
  ticket_number: 'CAS-00001',
  title: 'My project',
  status: 'draft',
  stage: null,
  dataset_title: 'Cohort data',
  created_on: '2026-10-30T14:03:11Z',
};
const submitted: RequestSummary = {
  ...draft,
  id: 'r2',
  ticket_number: 'CAS-00002',
  title: null,
  status: 'submitted',
  stage: 'Pre-Screening',
};

describe('RequestList', () => {
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  async function open(answer: () => { body: unknown; status?: number }, assigned = false) {
    const fixture = TestBed.createComponent(RequestList);
    fixture.componentRef.setInput('assigned', assigned);
    fixture.detectChanges();
    const { body, status = 200 } = answer();
    const endpoint = assigned ? `${api.replace('/requests', '')}/assigned-requests` : api;
    http.expectOne(endpoint).flush(body, { status, statusText: String(status) });
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('lists each request with its reference as a link, status and stage', async () => {
    const root = await open(() => ({ body: [draft, submitted] }));
    const rows = Array.from(root.querySelectorAll('tbody tr'));
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('a')?.textContent).toBe('CAS-00001');
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe('/requests/r1');
    expect(rows[0].textContent).toContain('My project');
    expect(rows[0].textContent).toContain('Draft');
    expect(rows[1].textContent).toContain('Submitted');
    expect(rows[1].textContent).toContain('Pre-Screening');
    expect(rows[1].textContent).toContain('—');
  });

  it('explains how to start one when there are none', async () => {
    const root = await open(() => ({ body: [] }));
    expect(root.querySelector('table')).toBeNull();
    expect(root.textContent).toContain('You have not made a request yet');
  });

  it('says so when the list cannot be loaded', async () => {
    const root = await open(() => ({
      body: { error: 'the request store is unavailable' },
      status: 502,
    }));
    expect(root.querySelector('ui-banner')?.textContent).toContain('request store is unavailable');
  });

  describe('as the list of requests assigned to the person', () => {
    it('asks for those, and says so in its heading', async () => {
      const root = await open(() => ({ body: [submitted] }), true);
      expect(root.querySelector('h1')?.textContent).toBe('Assigned to me');
      expect(root.querySelectorAll('tbody tr').length).toBe(1);
    });

    it('explains an empty list in its own words', async () => {
      const root = await open(() => ({ body: [] }), true);
      expect(root.textContent).toContain('No request has been assigned to you yet');
      expect(root.textContent).not.toContain('Start one from a dataset');
    });

    it('says so when it cannot be loaded', async () => {
      const root = await open(() => ({ body: 'upstream failure', status: 502 }), true);
      expect(root.querySelector('ui-banner')?.textContent).toContain('assigned to you');
    });
  });
});
