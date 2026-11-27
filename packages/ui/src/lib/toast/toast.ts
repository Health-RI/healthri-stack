import { Component, afterNextRender, computed, input, output, signal } from '@angular/core';

/** How a message reads: a done thing, a failure, or a neutral notice. */
export type ToastLevel = 'success' | 'error' | 'info';

/** One short message in the stack. */
export interface ToastMessage {
  /** Stable for the message's life; `dismiss` emits it. */
  readonly id: string;
  readonly level: ToastLevel;
  readonly text: string;
  /** How long it shows, in milliseconds, when not the stack's `duration`. */
  readonly duration?: number;
}

/** The words of the stack; the app's to word. */
export interface ToastLabels {
  /** The accessible name of the stack's region, e.g. "Notifications". */
  readonly region: string;
  /** The close button of a message, e.g. "Dismiss". */
  readonly dismiss: string;
  /** Read before a message, so its level does not rest on color and icon, e.g. "Error". */
  readonly level: Readonly<Record<ToastLevel, string>>;
}

/** How long a message shows before it leaves by itself: fairdata-form's (Bootstrap's) 5 seconds. */
const DEFAULT_DURATION_MS = 5000;

/**
 * A stack of short messages at the bottom of the screen ("Saved", "Could not delete the
 * distribution"), ported from fairdata-form's toasts: each one leaves by itself after a while, or
 * from its close button.
 *
 * Purely presentational: it renders the `toasts` it is given and emits `dismiss` with a message's
 * id when it is due to go; removing it from the list is the consumer's. Only the display timing
 * is the component's, in CSS: a message's time runs as an animation that pauses while the pointer
 * is over it or focus is inside it (Bootstrap's toast pauses the same way), then the message fades
 * and `dismiss` follows.
 *
 * Announcements: two persistent, visually hidden live regions repeat each new message, a polite
 * one (`role="status"`) for success and info and an assertive one (`role="alert"`) for an error,
 * so it is read once without moving focus. They are filled only after the first render, so a
 * message already in the list on page load (fairdata-form's server messages) is announced too.
 */
@Component({
  selector: 'ui-toast',
  templateUrl: './toast.html',
  styleUrl: './toast.scss',
  host: {
    role: 'region',
    '[attr.aria-label]': 'labels().region',
  },
})
export class Toast {
  readonly toasts = input.required<readonly ToastMessage[]>();
  readonly labels = input.required<ToastLabels>();
  /** How long a message shows, in milliseconds, unless it says otherwise. */
  readonly duration = input(DEFAULT_DURATION_MS);

  readonly dismiss = output<string>();

  /** The messages whose time is up, fading out before `dismiss`. */
  private readonly expired = signal<ReadonlySet<string>>(new Set());
  /** Whether the live regions may fill: not on the first render, which would not be announced. */
  protected readonly announcing = signal(false);

  protected readonly polite = computed(() =>
    this.toasts().filter((toast) => toast.level !== 'error'),
  );
  protected readonly assertive = computed(() =>
    this.toasts().filter((toast) => toast.level === 'error'),
  );

  constructor() {
    afterNextRender(() => this.announcing.set(true));
  }

  protected isLeaving(id: string): boolean {
    return this.expired().has(id);
  }

  /** A message's time ran out: it fades, and the end of the fade dismisses it. */
  protected expire(id: string): void {
    this.expired.update((ids) => new Set(ids).add(id));
  }

  /**
   * An animation of the message itself ended: its entrance, or the fade after its time ran out.
   * Its timer's end bubbles here too and is handled by `expire`.
   */
  protected onAnimationEnd(event: Event, id: string): void {
    if (event.target === event.currentTarget && this.expired().has(id)) {
      this.forget(id);
      this.dismiss.emit(id);
    }
  }

  /** Closed by hand: it goes at once, and focus moves to a neighbour rather than the page. */
  protected close(event: Event, id: string): void {
    const item = (event.currentTarget as HTMLElement).closest('li');
    const neighbour = item?.nextElementSibling ?? item?.previousElementSibling;
    neighbour?.querySelector('button')?.focus();
    this.forget(id);
    this.dismiss.emit(id);
  }

  /**
   * Drops the id from the expired set once the message is dismissed. Left there, a later message
   * that reuses the id (a constant like `'save-failed'`) would render already fading out.
   */
  private forget(id: string): void {
    this.expired.update((ids) => {
      const rest = new Set(ids);
      rest.delete(id);
      return rest;
    });
  }
}
