import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from './config.service';
import { PageNavigation } from './page-navigation';
import { SessionService, pathOnly } from './session.service';

describe('pathOnly', () => {
  it('drops the query and the fragment', () => {
    expect(pathOnly('/products/a?jira=failed#top')).toBe('/products/a');
    expect(pathOnly('/products/a')).toBe('/products/a');
  });
});

describe('SessionService', () => {
  let http: HttpTestingController;
  let service: SessionService;
  let go: jest.Mock;
  let api: string;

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
    service = TestBed.inject(SessionService);
    api = TestBed.inject(ConfigService).apiBaseUrl;
  });

  afterEach(() => {
    http.verify();
  });

  async function settle(): Promise<void> {
    TestBed.tick();
    await Promise.resolve();
  }

  it('is signed in once the server says who it is', async () => {
    expect(service.signedIn()).toBe(false);
    await settle();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner' });
    await settle();

    expect(service.signedIn()).toBe(true);
    expect(service.me.value()).toEqual({ name: 'Olivia Owner' });
  });

  it('is signed out, not failed, when the server answers 401', async () => {
    await settle();
    http.expectOne(`${api}/api/me`).flush({ error: 'x' }, { status: 401, statusText: 'x' });
    await settle();

    expect(service.signedIn()).toBe(false);
    expect(service.me.error()).toBeUndefined();
  });

  it('treats any other failure as an error', async () => {
    await settle();
    http.expectOne(`${api}/api/me`).flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();

    expect(service.me.error()).toBeDefined();
  });

  it('sends the browser to sign in and back to this page, without an old outcome', async () => {
    await TestBed.inject(Router).navigateByUrl('/products/alpha?jira=failed');
    await settle();
    http.expectOne(`${api}/api/me`).flush(null, { status: 401, statusText: 'x' });

    service.login();

    expect(go).toHaveBeenCalledWith(`${api}/oauth/atlassian/login?return_to=%2Fproducts%2Falpha`);
  });

  it('lets a signed-in visitor through and sends anyone else to sign in', async () => {
    await settle();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner' });

    const allowed = firstValueFrom(service.requireSignIn('/products/alpha'));
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner' });
    expect(await allowed).toBe(true);
    expect(go).not.toHaveBeenCalled();

    const refused = firstValueFrom(service.requireSignIn('/products/alpha'));
    http.expectOne(`${api}/api/me`).flush(null, { status: 401, statusText: 'x' });
    expect(await refused).toBe(false);
    expect(go).toHaveBeenCalledWith(`${api}/oauth/atlassian/login?return_to=%2Fproducts%2Falpha`);
  });

  it('logs out on the server, then asks who is signed in again', async () => {
    await settle();
    http.expectOne(`${api}/api/me`).flush({ name: 'Olivia Owner' });
    await settle();
    service.markExpired();

    const done = service.logout();
    const request = http.expectOne(`${api}/api/auth/logout`);
    expect(request.request.method).toBe('POST');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await done;
    await settle();

    expect(service.expired()).toBe(false);
    http.expectOne(`${api}/api/me`).flush(null, { status: 401, statusText: 'x' });
    await settle();
    expect(service.signedIn()).toBe(false);
  });
});
