import { TestBed } from '@angular/core/testing';
import Keycloak from 'keycloak-js';
import { SessionService } from '../../core/session.service';
import { SessionNotice } from './session-notice';

describe('SessionNotice', () => {
  const login = jest.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    login.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: Keycloak, useValue: { login } }] });
  });

  it('shows nothing while the session is fine', () => {
    const fixture = TestBed.createComponent(SessionNotice);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });

  it('says the session has ended, and signs in again to the same page', () => {
    TestBed.inject(SessionService).markExpired();
    const fixture = TestBed.createComponent(SessionNotice);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Your session has ended');
    element.querySelector('button')?.click();
    expect(login).toHaveBeenCalledWith({ redirectUri: window.location.href });
  });
});
