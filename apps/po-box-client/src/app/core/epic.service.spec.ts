import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Draft } from './chat.model';
import { ConfigService } from './config.service';
import { EpicService } from './epic.service';

describe('EpicService', () => {
  let http: HttpTestingController;
  let service: EpicService;
  let base: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(EpicService);
    base = `${TestBed.inject(ConfigService).apiBaseUrl}/api/products`;
  });

  afterEach(() => {
    http.verify();
  });

  it('asks for one short page and leaves the search out when there is none', () => {
    service.list('img2catalog', { text: '  ', pageSize: 10 }).subscribe();
    const request = http.expectOne((r) => r.url === `${base}/img2catalog/epics`);
    expect(request.request.params.get('page_size')).toBe('10');
    expect(request.request.params.has('q')).toBe(false);
    request.flush({ items: [], total: 0, page: 1, page_size: 10 });
  });

  it('sends the search text trimmed', () => {
    service.list('a', { text: ' xnat ', pageSize: 10 }).subscribe();
    const request = http.expectOne((r) => r.url === `${base}/a/epics`);
    expect(request.request.params.get('q')).toBe('xnat');
    request.flush({ items: [], total: 0, page: 1, page_size: 10 });
  });

  it('encodes the product id in the path', () => {
    service.list('a/b', { text: '', pageSize: 10 }).subscribe();
    http.expectOne((r) => r.url === `${base}/a%2Fb/epics`).flush({});
  });

  it('asks for a suggestion with the draft', () => {
    const draft: Draft = { id: 'draft-1', ticket_type: 'task', title: 't', fields: [] };
    let epic: unknown;
    service.suggest('a', draft).subscribe((suggestion) => {
      epic = suggestion.epic;
    });
    const request = http.expectOne(`${base}/a/epics/suggest`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ draft });
    request.flush({ epic: { key: 'IMPL-1', summary: 'Metadata' } });
    expect(epic).toEqual({ key: 'IMPL-1', summary: 'Metadata' });
  });
});
