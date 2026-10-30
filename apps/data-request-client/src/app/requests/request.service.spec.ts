import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../core/config.service';
import { aRequest } from './request.fixture';
import { RequestService } from './request.service';

describe('RequestService', () => {
  let service: RequestService;
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(RequestService);
    http = TestBed.inject(HttpTestingController);
    api = `${TestBed.inject(ConfigService).apiBaseUrl}/api/requests`;
  });

  afterEach(() => {
    http.verify();
  });

  it('creates a request by naming the dataset, and nothing else about it', () => {
    service.create('https://x/1').subscribe();
    const request = http.expectOne(api);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ dataset_identifier: 'https://x/1' });
    request.flush(aRequest());
  });

  it('looks a dataset up by its identifier, encoded as a query parameter', () => {
    service.resolveDataset('https://x/a b?c=d').subscribe();
    const request = http.expectOne((candidate) => candidate.url.endsWith('/api/datasets/resolve'));
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('iri')).toBe('https://x/a b?c=d');
    request.flush({ identifier: 'https://x/a b?c=d', title: null });
  });

  it('lists and reads requests', () => {
    service.list().subscribe();
    expect(http.expectOne(api).request.method).toBe('GET');
    service.get('r1').subscribe();
    expect(http.expectOne(`${api}/r1`).request.method).toBe('GET');
  });

  it('replaces a section by putting its content to the section’s own path', () => {
    const content = aRequest().project;
    service.saveSection('r1', 'project', content).subscribe();
    const request = http.expectOne(`${api}/r1/project`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(content);
  });

  it('submits with a post and no body', () => {
    service.submit('r1').subscribe();
    const request = http.expectOne(`${api}/r1/submit`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toBeNull();
  });
});
