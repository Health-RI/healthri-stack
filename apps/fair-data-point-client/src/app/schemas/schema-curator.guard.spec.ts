import Keycloak from 'keycloak-js';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import type { Observable } from 'rxjs';
import { firstValueFrom } from 'rxjs';
import type { Me } from '../core/me.model';
import { FlashMessageService } from '../shared/flash-message/flash-message.service';
import { NOT_A_CURATOR_MESSAGE, schemaCuratorGuard } from './schema-curator.guard';

const me = (roles: string[]): Me =>
  ({ sub: 'someone', roles, preferred_username: 'someone' }) as Me;

describe('schemaCuratorGuard', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        // Signed in: who the person is comes from `GET /me`, which these specs answer.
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
        schemaCuratorGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot) as Observable<
          boolean | UrlTree
        >,
      ),
    );

  const answerMe = (answer: Me | 'fail'): void => {
    const request = TestBed.inject(HttpTestingController).expectOne((r) =>
      r.url.endsWith('/api/me'),
    );
    if (answer === 'fail') {
      request.flush('nope', { status: 500, statusText: 'Server Error' });
    } else {
      request.flush(answer);
    }
  };

  it('lets a curator in', async () => {
    const result = run();
    answerMe(me(['schema-curator']));
    expect(await result).toBe(true);
  });

  it('sends anyone else to the list, with a message', async () => {
    const result = run();
    answerMe(me([]));
    const outcome = await result;
    expect(outcome).toBeInstanceOf(UrlTree);
    expect(String(outcome)).toBe('/schemas');
    expect(TestBed.inject(FlashMessageService).take()).toBe(NOT_A_CURATOR_MESSAGE);
  });

  it('opens the page when who is signed in cannot be found out; the server decides', async () => {
    const result = run();
    answerMe('fail');
    expect(await result).toBe(true);
  });
});
