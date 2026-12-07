import { Component, type ElementRef, afterRenderEffect, inject, viewChild } from '@angular/core';
import { Button } from '@health-ri/ui';
import { ConversationService } from '../../core/conversation.service';
import { SessionService } from '../../core/session.service';

/**
 * Asks the person to sign in again when the session ended under a message they sent. The server
 * keeps sessions in memory and its hosting stops it when idle, so the message that finds the
 * session gone is the first thing the person does after a pause: the point of this dialog is to
 * say plainly that the message was kept, so signing in feels safe.
 *
 * It is a native modal `<dialog>`, so focus stays inside it and the page behind is inert. "Not
 * now" (or Escape) closes it for this failure only: the page still shows the error and the app's
 * banner offers to sign in, and the message stays in the browser until it is sent.
 */
@Component({
  selector: 'pob-session-ended-dialog',
  imports: [Button],
  templateUrl: './session-ended-dialog.html',
  styleUrl: './session-ended-dialog.scss',
})
export class SessionEndedDialog {
  private readonly conversation = inject(ConversationService);
  private readonly session = inject(SessionService);

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    // Each send starts by clearing `signInNeeded`, so a failure after a dismissed one asks again.
    afterRenderEffect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.conversation.signInNeeded()) {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  protected signIn(): void {
    this.session.login();
  }

  /** Closes the dialog without signing in; Escape does the same natively. */
  protected dismiss(): void {
    this.dialog().nativeElement.close();
  }
}
