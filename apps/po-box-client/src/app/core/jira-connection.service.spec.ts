import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ConfigService } from './config.service';
import {
  JiraConnectionService,
  JiraOutcome,
  parseJiraOutcome,
  pathOnly,
} from './jira-connection.service';
import { PageNavigation } from './page-navigation';

describe('parseJiraOutcome', () => {
  it('knows the three outcomes the server writes', () => {
    expect(parseJiraOutcome('connected')).toBe(JiraOutcome.connected);
    expect(parseJiraOutcome('failed')).toBe(JiraOutcome.failed);
    expect(parseJiraOutcome('no_site')).toBe(JiraOutcome.noSite);
  });

  it('treats anything else in the address as no outcome', () => {
    expect(parseJiraOutcome('<script>')).toBeNull();
    expect(parseJiraOutcome('')).toBeNull();
    expect(parseJiraOutcome(undefined)).toBeNull();
    expect(parseJiraOutcome(null)).toBeNull();
  });
});

describe('pathOnly', () => {
  it('drops the query and the fragment', () => {
    expect(pathOnly('/products/a?jira=failed#top')).toBe('/products/a');
    expect(pathOnly('/products/a')).toBe('/products/a');
  });
});

describe('JiraConnectionService', () => {
  let http: HttpTestingController;
  let service: JiraConnectionService;
  let go: jest.Mock;
  let base: string;

  beforeEach(() => {
    go = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: '**', children: [] }]),
        { provide: PageNavigation, useValue: { go } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(JiraConnectionService);
    base = `${TestBed.inject(ConfigService).apiBaseUrl}/api/jira/connection`;
  });

  afterEach(() => {
    http.verify();
  });

  async function settle(): Promise<void> {
    TestBed.tick();
    await Promise.resolve();
  }

  it('is not connected until the server says so', async () => {
    expect(service.connected()).toBe(false);
    await settle();
    http.expectOne(base).flush({ connected: true, name: 'Olivia Owner' });
    await settle();
    expect(service.connected()).toBe(true);
  });

  it('counts a failed check as not connected', async () => {
    await settle();
    http.expectOne(base).flush({ error: 'nope' }, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(service.connected()).toBe(false);
  });

  it('asks the server for the Atlassian address and goes there, returning to this page', async () => {
    await TestBed.inject(Router).navigateByUrl('/products/alpha?jira=failed');
    await settle();
    http.expectOne(base).flush({ connected: false });

    const done = service.connect();
    const request = http.expectOne(`${base}/authorize`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ return_to: '/products/alpha' });
    request.flush({ url: 'https://auth.example/authorize?state=x' });
    await done;

    expect(go).toHaveBeenCalledWith('https://auth.example/authorize?state=x');
  });

  it('does not leave the page when the server refuses to start a sign-in', async () => {
    await settle();
    http.expectOne(base).flush({ connected: false });

    const done = service.connect();
    http
      .expectOne(`${base}/authorize`)
      .flush({ error: 'no' }, { status: 422, statusText: 'Unprocessable' });

    await expect(done).rejects.toBeDefined();
    expect(go).not.toHaveBeenCalled();
  });

  it('forgets the sign-in on the server and then asks again', async () => {
    await settle();
    http.expectOne(base).flush({ connected: true, name: 'Olivia Owner' });
    await settle();

    const done = service.disconnect();
    const request = http.expectOne((r) => r.method === 'DELETE' && r.url === base);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
    await settle();

    http.expectOne(base).flush({ connected: false });
    await settle();
    expect(service.connected()).toBe(false);
  });
});
