import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConversationService } from '../../core/conversation.service';
import { SessionService } from '../../core/session.service';
import { SessionEndedDialog } from './session-ended-dialog';

describe('SessionEndedDialog', () => {
  const signInNeeded = signal(false);
  const login = jest.fn();

  function render() {
    signInNeeded.set(false);
    login.mockClear();
    TestBed.configureTestingModule({
      providers: [
        { provide: ConversationService, useValue: { signInNeeded } },
        { provide: SessionService, useValue: { login } },
      ],
    });
    const fixture = TestBed.createComponent(SessionEndedDialog);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const dialog = host.querySelector('dialog');
    if (!dialog) {
      throw new Error('no dialog');
    }
    const button = (label: string) =>
      [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === label);
    return { fixture, dialog, button };
  }

  it('stays closed while the session is fine', () => {
    expect(render().dialog.open).toBe(false);
  });

  it('opens when the session ended under a message, and says the message was kept', async () => {
    const { fixture, dialog } = render();
    signInNeeded.set(true);
    await fixture.whenStable();

    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain('Your session has ended');
    expect(dialog.textContent).toContain('Your message was kept');
  });

  it('sends the person to sign in', async () => {
    const { fixture, button } = render();
    signInNeeded.set(true);
    await fixture.whenStable();

    button('Sign in with Atlassian')?.click();

    expect(login).toHaveBeenCalledTimes(1);
  });

  it('closes on "Not now" without signing in, and asks again at the next failure', async () => {
    const { fixture, dialog, button } = render();
    signInNeeded.set(true);
    await fixture.whenStable();

    button('Not now')?.click();
    expect(dialog.open).toBe(false);
    expect(login).not.toHaveBeenCalled();

    // The next send clears the flag and the next failure sets it again.
    signInNeeded.set(false);
    await fixture.whenStable();
    signInNeeded.set(true);
    await fixture.whenStable();
    expect(dialog.open).toBe(true);
  });

  it('closes by itself once the session is back', async () => {
    const { fixture, dialog } = render();
    signInNeeded.set(true);
    await fixture.whenStable();
    signInNeeded.set(false);
    await fixture.whenStable();

    expect(dialog.open).toBe(false);
  });
});
