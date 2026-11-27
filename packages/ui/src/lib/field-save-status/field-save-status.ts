import { Component, computed, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { StatusIcon } from '../status-icon/status-icon';

/**
 * Whether one field's value is stored. `unsaved` is text typed into an entry field (a tag being
 * written) that the user still has to commit before it is part of the value at all.
 */
export type FieldSaveState = 'idle' | 'saved' | 'error' | 'unsaved';

/** The words of the badge and its buttons; the app's to word. */
export interface FieldSaveStatusLabels {
  /** e.g. "Saved" */
  readonly saved: string;
  /** e.g. "Not saved" */
  readonly notSaved: string;
  /** The button that sends a failed save again, e.g. "Retry". */
  readonly retry: string;
  /** The button that commits the text left in an entry field, e.g. "Save". */
  readonly save: string;
}

interface Settled {
  readonly state: FieldSaveState;
  readonly count: number;
}

/**
 * One field's save status, beside its label where the user is looking; ported from
 * fairdata-form's per-field badge. Purely presentational: the consumer's autosave service says
 * what is true through `state` and `settledCount`, and the badge decides how to show it.
 *
 * - `saved`: a green "Saved" that fades out by itself after a few seconds.
 * - `error`: a red "Not saved" with a Retry button (`retry`), until the state changes.
 * - `unsaved`: an amber Save button (`commit`) for text not yet committed.
 *
 * `settledCount` grows by one every time a save of this field finishes, success or failure. A
 * new count restarts the fade, and if the previous badge of the same kind was still showing (a
 * second save while "Saved" shows, a Retry that failed again) the badge bounces once with a ring,
 * so that second save is noticed rather than lost on a badge that was already there. With reduced
 * motion only the ring stays. Each count's badge is created anew (the `@for` over one count in the
 * template), which is how a CSS animation restarts.
 *
 * The host is a polite live region, so the change is announced without moving focus.
 */
@Component({
  selector: 'ui-field-save-status',
  imports: [StatusIcon],
  templateUrl: './field-save-status.html',
  styleUrl: './field-save-status.scss',
  host: { 'aria-live': 'polite' },
})
export class FieldSaveStatus {
  readonly state = input<FieldSaveState>('idle');
  readonly settledCount = input(0);
  readonly labels = input.required<FieldSaveStatusLabels>();

  readonly retry = output();
  readonly commit = output();

  /** The count whose "Saved" has faded out; `null` until one has. */
  private readonly fadedCount = signal<number | null>(null);

  private readonly settled = computed<Settled>(() => ({
    state: this.state(),
    count: this.settledCount(),
  }));

  /** Whether the current badge bounces: it replaced one of its own kind that still showed. */
  protected readonly pop = linkedSignal<Settled, boolean>({
    source: this.settled,
    computation: (current, previous) => {
      if (previous === undefined || current.count === previous.source.count) {
        return false;
      }
      const before = previous.source;
      if (current.state === 'error') {
        return before.state === 'error';
      }
      if (current.state === 'saved') {
        return before.state === 'saved' && untracked(this.fadedCount) !== before.count;
      }
      return false;
    },
  });

  /** The fade of "Saved" ended; an animation of the badge inside it bubbles here too and is not that. */
  protected onSavedAnimationEnd(event: Event): void {
    if (event.target === event.currentTarget) {
      this.fadedCount.set(this.settledCount());
    }
  }
}
