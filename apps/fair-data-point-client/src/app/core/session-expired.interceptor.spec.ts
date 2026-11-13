import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import Keycloak from 'keycloak-js';
import { environment } from '../../environments/environment';
import { SessionService } from './session.service';
import { sessionExpiredInterceptor } from './session-expired.interceptor';

describe('sessionExpiredInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let session: SessionService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([sessionExpiredInterceptor])),
        provideHttpClientTesting(),
        { provide: Keycloak, useValue: { login: jest.fn() } },
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    session = TestBed.inject(SessionService);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('marks the session as ended when our API answers 401', () => {
    http.get(`${environment.apiBaseUrl}/api/me`).subscribe({ error: () => undefined });
    httpMock
      .expectOne(`${environment.apiBaseUrl}/api/me`)
      .flush('nope', { status: 401, statusText: 'Unauthorized' });

    expect(session.expired()).toBe(true);
  });

  it('ignores a 401 from another service, and other failures from ours', () => {
    http.get('https://elsewhere.example/data').subscribe({ error: () => undefined });
    httpMock
      .expectOne('https://elsewhere.example/data')
      .flush('nope', { status: 401, statusText: 'Unauthorized' });
    http.get(`${environment.apiBaseUrl}/api/me`).subscribe({ error: () => undefined });
    httpMock
      .expectOne(`${environment.apiBaseUrl}/api/me`)
      .flush('boom', { status: 500, statusText: 'Server Error' });

    expect(session.expired()).toBe(false);
  });
});
