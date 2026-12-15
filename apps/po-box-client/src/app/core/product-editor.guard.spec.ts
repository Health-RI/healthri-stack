import { TestBed } from '@angular/core/testing';
import {
  Router,
  UrlTree,
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
} from '@angular/router';
import { firstValueFrom, isObservable, of, type Observable } from 'rxjs';
import type { Me } from './me.model';
import { productEditorGuard } from './product-editor.guard';
import { SessionService } from './session.service';

describe('productEditorGuard', () => {
  let login: jest.Mock;

  function run(me: Me | null): Promise<boolean | UrlTree> {
    login = jest.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: SessionService, useValue: { current: () => of(me), login } }],
    });
    const outcome = TestBed.runInInjectionContext(() =>
      productEditorGuard({} as ActivatedRouteSnapshot, { url: '/catalog' } as RouterStateSnapshot),
    );
    if (!isObservable(outcome)) {
      throw new Error('the guard answers with an observable');
    }
    return firstValueFrom(outcome as Observable<boolean | UrlTree>);
  }

  it('lets in a person the server says may edit', async () => {
    expect(await run({ name: 'Olivia', can_edit_products: true })).toBe(true);
  });

  it('sends a person who may not edit to the home page', async () => {
    const outcome = await run({ name: 'Otto', can_edit_products: false });

    expect(outcome).toBeInstanceOf(UrlTree);
    expect(TestBed.inject(Router).serializeUrl(outcome as UrlTree)).toBe('/');
  });

  it('sends a visitor to sign in, and back to the page they asked for', async () => {
    expect(await run(null)).toBe(false);
    expect(login).toHaveBeenCalledWith('/catalog');
  });
});
