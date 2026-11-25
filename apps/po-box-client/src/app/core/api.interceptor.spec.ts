import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { apiInterceptor } from './api.interceptor';
import { ConfigService } from './config.service';
import { SessionService } from './session.service';

describe('apiInterceptor', () => {
  let http: HttpClient;
  let controller: HttpTestingController;
  let api: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ConfigService).apiBaseUrl;
  });

  it('sends the session cookie with calls to the API, and only to the API', () => {
    http.get(`${api}/api/products`).subscribe();
    http.get('https://elsewhere.example/data').subscribe();

    expect(controller.expectOne(`${api}/api/products`).request.withCredentials).toBe(true);
    expect(controller.expectOne('https://elsewhere.example/data').request.withCredentials).toBe(
      false,
    );
  });

  it('notes that the session has ended when a call comes back 401', () => {
    const session = TestBed.inject(SessionService);
    controller.match(() => true).forEach((request) => request.flush(null));
    http.get(`${api}/api/products`).subscribe({ error: () => undefined });
    controller
      .expectOne(`${api}/api/products`)
      .flush({ error: 'x' }, { status: 401, statusText: 'Unauthorized' });

    expect(session.expired()).toBe(true);
  });

  it('does not take the 401 that says nobody is signed in for a session that ended', () => {
    const session = TestBed.inject(SessionService);
    http.get(`${api}/api/me`).subscribe({ error: () => undefined });
    controller
      .match(`${api}/api/me`)
      .forEach((request) => request.flush(null, { status: 401, statusText: 'Unauthorized' }));

    expect(session.expired()).toBe(false);
  });
});
