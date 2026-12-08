import { Component, DestroyRef, inject, signal } from '@angular/core';

/**
 * How long, in milliseconds, a reply may take before the indicator says that it can take a while.
 * Most replies come within this; past it, a person starts to wonder whether something is stuck.
 */
export const SLOW_REPLY_MS = 15_000;

/**
 * What the chat shows while the assistant works on a reply: animated dots and "Drafting…", and,
 * once it has taken a while, that it can take up to a minute. It exists only while a reply is on
 * its way, so its timer starts when it appears and stops when the reply comes.
 */
@Component({
  selector: 'pob-reply-pending',
  templateUrl: './reply-pending.html',
  styleUrl: './reply-pending.scss',
})
export class ReplyPending {
  protected readonly slow = signal(false);

  constructor() {
    const timer = setTimeout(() => {
      this.slow.set(true);
    }, SLOW_REPLY_MS);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
    });
  }
}
