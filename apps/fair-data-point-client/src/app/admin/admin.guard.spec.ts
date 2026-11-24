import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import Keycloak from 'keycloak-js';
import { type Observable, firstValueFrom } from 'rxjs';
import type { Me } from '../core/me.model';
import { FlashMessageService } from '../shared/flash-message/flash-message.service';
import { NOT_AN_ADMIN_MESSAGE, adminGuard } from './admin.guard';

const me = (roles: string[]): Me =>
  ({ sub: 'someone', roles, preferred_username: 'someone' }) as Me;

describe('adminGuard', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: Keycloak, useValue: { authenticated: true } },
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
  });

  const run = (): Promise<boolean | UrlTree> =>
    TestBed.runInInjectionContext(() =>
      firstValueFrom(
        adminGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot) as Observable<
          boolean | UrlTree
        >,
      ),
    );

  const answerMe = (answer: Me): void => {
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/api/me'))
      .flush(answer);
  };

  it('lets an admin in', async () => {
    const result = run();
    answerMe(me(['admin']));
    expect(await result).toBe(true);
  });

  it('sends anyone else home, with a message', async () => {
    const result = run();
    answerMe(me(['schema-curator']));
    const outcome = await result;
    expect(outcome).toBeInstanceOf(UrlTree);
    expect(String(outcome)).toBe('/');
    expect(TestBed.inject(FlashMessageService).take()).toBe(NOT_AN_ADMIN_MESSAGE);
  });
});
