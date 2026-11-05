import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ConfigService } from './config.service';
import { ContentService } from './content.service';

describe('ContentService', () => {
  let content: ContentService;
  let http: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    content = TestBed.inject(ContentService);
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ConfigService).apiBaseUrl;
  });

  afterEach(() => http.verify());

  it('asks for a page by language and path', () => {
    content.page('en', '/en/services/x').subscribe();
    const request = http.expectOne((r) => r.url === `${api}/api/pages`);
    expect(request.request.params.get('lang')).toBe('en');
    expect(request.request.params.get('path')).toBe('/en/services/x');
    request.flush({});
  });

  it('asks for the site, the services and the not-found page by language', () => {
    content.site('nl').subscribe();
    content.serviceOverview('en').subscribe();
    content.notFound('nl').subscribe();
    http.expectOne(`${api}/api/site/nl`).flush({});
    http.expectOne(`${api}/api/services/en`).flush({});
    http.expectOne(`${api}/api/not-found/nl`).flush({});
  });
});
