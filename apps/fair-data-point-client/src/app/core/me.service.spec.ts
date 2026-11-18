import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import Keycloak from 'keycloak-js';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { MeService } from './me.service';

function setUp(authenticated: boolean): { service: MeService; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      { provide: Keycloak, useValue: { authenticated } },
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  return { service: TestBed.inject(MeService), http: TestBed.inject(HttpTestingController) };
}

describe('MeService', () => {
  it('asks the server who a signed-in person is', async () => {
    const { service, http } = setUp(true);
    expect(service.signedIn).toBe(true);

    const me = firstValueFrom(service.get());
    http.expectOne(`${environment.apiBaseUrl}/api/me`).flush({ subject: 's', roles: ['admin'] });

    expect(await me).toEqual({ subject: 's', roles: ['admin'] });
    http.verify();
  });

  it('answers "nobody" for a visitor without asking, so no 401 reads as an ended session', async () => {
    const { service, http } = setUp(false);
    expect(service.signedIn).toBe(false);

    expect(await firstValueFrom(service.get())).toBeNull();
    http.expectNone(`${environment.apiBaseUrl}/api/me`);
    http.verify();
  });
});
