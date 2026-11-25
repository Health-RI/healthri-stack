import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from './config.service';
import { JiraConnectionService, JiraOutcome, parseJiraOutcome } from './jira-connection.service';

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

describe('JiraConnectionService', () => {
  let http: HttpTestingController;
  let service: JiraConnectionService;
  let url: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(JiraConnectionService);
    url = `${TestBed.inject(ConfigService).apiBaseUrl}/api/jira/connection`;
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
    http.expectOne(url).flush({ connected: true, name: 'Olivia Owner' });
    await settle();
    expect(service.connected()).toBe(true);
  });

  it('counts a failed check as not connected', async () => {
    await settle();
    http.expectOne(url).flush({ error: 'nope' }, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(service.connected()).toBe(false);
  });

  it('asks the server again when told the sign-in had ended', async () => {
    await settle();
    http.expectOne(url).flush({ connected: true, name: 'Olivia Owner' });
    await settle();

    service.reload();
    await settle();
    http.expectOne(url).flush({ connected: false });
    await settle();

    expect(service.connected()).toBe(false);
  });
});
