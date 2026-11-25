import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { JiraConnectionService } from '../../core/jira-connection.service';
import { SessionService } from '../../core/session.service';
import { JiraStatus } from './jira-status';

describe('JiraStatus', () => {
  const connection = signal<{ connected: boolean; name?: string } | undefined>(undefined);
  let login: jest.Mock;

  function render(outcome?: string) {
    login = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: SessionService, useValue: { login } },
        {
          provide: JiraConnectionService,
          useValue: {
            connection: {
              hasValue: () => connection() !== undefined,
              value: () => connection(),
            },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(JiraStatus);
    fixture.componentRef.setInput('outcome', outcome);
    fixture.detectChanges();
    return fixture;
  }

  const host = (fixture: ReturnType<typeof render>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  it('says nothing while the Atlassian sign-in is good', () => {
    connection.set({ connected: true, name: 'Olivia Owner' });
    const fixture = render();

    expect(host(fixture).textContent.trim()).toBe('');
  });

  it('says the sign-in has ended, and offers to sign in again', () => {
    connection.set({ connected: false });
    const fixture = render();

    expect(host(fixture).textContent).toContain('Your Jira sign-in has ended');
    [...host(fixture).querySelectorAll('button')]
      .find((b) => b.textContent.includes('Sign in with Atlassian'))
      ?.click();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['connected', 'You are signed in with Atlassian.'],
    ['failed', 'did not work, or was not approved'],
    ['no_site', 'cannot reach the Jira site'],
  ])('says how coming back from Atlassian went: %s', async (outcome, text) => {
    connection.set({ connected: true });
    const fixture = render(outcome);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host(fixture).textContent).toContain(text);
  });

  it('removes the outcome from the address so a reload does not repeat it', async () => {
    connection.set({ connected: true });
    const fixture = render();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/products/alpha?jira=failed');
    fixture.componentRef.setInput('outcome', 'failed');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(router.url).toBe('/products/alpha');
  });

  it('ignores an outcome it does not know', async () => {
    connection.set({ connected: true });
    const fixture = render('<b>hacked</b>');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host(fixture).textContent).not.toContain('hacked');
    expect(host(fixture).querySelector('ui-banner')).toBeNull();
  });
});
