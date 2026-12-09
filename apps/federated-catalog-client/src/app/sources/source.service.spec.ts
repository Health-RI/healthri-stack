import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from '../core/config.service';
import type { SourcePayload } from './source.model';
import { SourceService } from './source.service';

describe('SourceService', () => {
  let service: SourceService;
  let httpMock: HttpTestingController;
  let base: string;

  const payload: SourcePayload = {
    label: 'Alpha',
    kind: 'metadata_point',
    base_url: 'https://alpha.example',
    endpoint_url: 'https://alpha.example/api/search/sparql',
    active: true,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SourceService);
    httpMock = TestBed.inject(HttpTestingController);
    base = `${TestBed.inject(ConfigService).apiBaseUrl}/api/sources`;
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('lists, creates, updates and removes sources', () => {
    service.list().subscribe();
    expect(httpMock.expectOne(base).request.method).toBe('GET');

    service.create(payload).subscribe();
    const create = httpMock.expectOne(base);
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual(payload);

    service.update('abc', payload).subscribe();
    const update = httpMock.expectOne(`${base}/abc`);
    expect(update.request.method).toBe('PUT');
    expect(update.request.body).toEqual(payload);

    service.remove('abc').subscribe();
    expect(httpMock.expectOne(`${base}/abc`).request.method).toBe('DELETE');
  });

  it('runs health checks for one source and for all of them', () => {
    service.checkHealth('abc').subscribe();
    expect(httpMock.expectOne(`${base}/abc/health-check`).request.method).toBe('POST');

    service.checkAllHealth().subscribe();
    expect(httpMock.expectOne(`${base}/health-check`).request.method).toBe('POST');
  });
});
