import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { appRoutes } from '../app.routes';
import { NotFoundPage } from './not-found-page';

describe('NotFoundPage', () => {
  it('says there is nothing here and links back to where there is something', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(NotFoundPage);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toBe('Page not found');
    expect(Array.from(root.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/requests',
    ]);
  });

  it('is what an address that matches no route gets, and is the last route', () => {
    const last = appRoutes.at(-1);
    expect(last?.path).toBe('**');
    expect(last?.component).toBe(NotFoundPage);
    // Not behind the sign-in guard: a mistyped address should not send anyone to log in first.
    expect(last?.canActivate).toBeUndefined();
  });
});
