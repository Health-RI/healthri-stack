import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { JiraConnectionService } from '../../core/jira-connection.service';
import { JiraStatus } from './jira-status';

describe('JiraStatus', () => {
  const connection = signal<{ connected: boolean; name?: string } | undefined>(undefined);
  let connect: jest.Mock;
  let disconnect: jest.Mock;

  function render(outcome?: string) {
    connect = jest.fn(() => Promise.resolve());
    disconnect = jest.fn(() => Promise.resolve());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        {
          provide: JiraConnectionService,
          useValue: {
            connection: {
              hasValue: () => connection() !== undefined,
              value: () => connection(),
              error: () => undefined,
            },
            connect,
            disconnect,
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
  const button = (fixture: ReturnType<typeof render>, label: string) =>
    [...host(fixture).querySelectorAll('button')].find((b) => b.textContent.includes(label));

  it('offers to sign in when the person is not signed in', () => {
    connection.set({ connected: false });
    const fixture = render();

    expect(host(fixture).textContent).toContain('You are not signed in to Jira');
    button(fixture, 'Sign in to Jira')?.click();
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('names who they are signed in as and lets them sign out', () => {
    connection.set({ connected: true, name: 'Olivia Owner' });
    const fixture = render();

    expect(host(fixture).textContent).toContain('Signed in to Jira as Olivia Owner');
    expect(button(fixture, 'Sign in to Jira')).toBeUndefined();
    button(fixture, 'Sign out of Jira')?.click();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('shows what the failure was and keeps the page usable', async () => {
    connection.set({ connected: false });
    const fixture = render();
    connect.mockRejectedValueOnce(new Error('boom'));

    button(fixture, 'Sign in to Jira')?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host(fixture).textContent).toContain('Something went wrong');
    expect(button(fixture, 'Sign in to Jira')?.disabled).toBe(false);
  });

  it.each([
    ['connected', 'You are signed in to Jira.'],
    ['failed', 'did not work, or was not approved'],
    ['no_site', 'cannot reach the Jira site'],
  ])('says how coming back from Atlassian went: %s', async (outcome, text) => {
    connection.set({ connected: false });
    const fixture = render(outcome);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host(fixture).textContent).toContain(text);
  });

  it('removes the outcome from the address so a reload does not repeat it', async () => {
    connection.set({ connected: false });
    const fixture = render();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/products/alpha?jira=failed');
    fixture.componentRef.setInput('outcome', 'failed');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(router.url).toBe('/products/alpha');
  });

  it('ignores an outcome it does not know', async () => {
    connection.set({ connected: false });
    const fixture = render('<b>hacked</b>');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host(fixture).textContent).not.toContain('hacked');
    expect(host(fixture).querySelector('ui-banner')).toBeNull();
  });
});
