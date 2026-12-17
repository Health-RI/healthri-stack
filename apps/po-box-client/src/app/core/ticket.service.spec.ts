import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Draft } from './chat.model';
import { ConfigService } from './config.service';
import { TicketService } from './ticket.service';

const draft: Draft = { id: 'draft-1', ticket_type: 'task', title: 't', fields: [] };

describe('TicketService', () => {
  let http: HttpTestingController;
  let service: TicketService;
  let base: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(TicketService);
    base = `${TestBed.inject(ConfigService).apiBaseUrl}/api/tickets`;
  });

  afterEach(() => {
    http.verify();
  });

  it('previews with the chosen epic, or none yet', () => {
    service.preview('a', draft, null).subscribe();
    const request = http.expectOne(`${base}/preview`);
    expect(request.request.body).toEqual({ product_id: 'a', draft, epic_key: null });
    request.flush({ ready: false, problems: [], project_key: 'IMPL' });
  });

  it('creates with the epic, the attempt key and what the conversation cost', () => {
    let key: string | undefined;
    const usage = { input_tokens: 1200, output_tokens: 300 };
    service.create('a', draft, 'IMPL-2', 'attempt-1', usage).subscribe((ticket) => {
      key = ticket.key;
    });
    const request = http.expectOne(base);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      product_id: 'a',
      draft,
      epic_key: 'IMPL-2',
      idempotency_key: 'attempt-1',
      usage,
    });
    request.flush({ key: 'IMPL-100', url: 'http://jira/browse/IMPL-100' });
    expect(key).toBe('IMPL-100');
  });

  it('makes a different key for each attempt', () => {
    expect(service.newAttemptKey()).not.toBe(service.newAttemptKey());
  });
});
