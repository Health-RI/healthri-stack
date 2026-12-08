import { DOCUMENT, Service, inject, signal } from '@angular/core';
import { type OffscreenPosition, PageScroll } from './page-scroll';

/** What the page says of a reply that came while the person was not looking: the tab title, the button. */
export const NEW_REPLY_NOTE = 'New reply';

/** What `arrived` did with a reply: nothing, scrolled to it, or offered to. */
export type ArrivalOutcome = 'in-view' | 'revealed' | 'offered';

/**
 * Brings a new reply into view without pulling the page from under the person.
 *
 * `begin()` notes where the page is: when a message goes out, and when a conversation is opened or
 * cleared (a message sent again after signing in goes out with no click on this page, and the page
 * as it was on opening stands for where the person was). When the reply has been drawn,
 * `arrived()` decides:
 * - the reply, and the questions under it, are already in full view: nothing to do;
 * - the person stayed where they were: scroll to the start of the reply;
 * - the person scrolled elsewhere while waiting: leave the page alone and offer a "New reply"
 *   button (`offer`), which goes once they go to the reply, by the button or by scrolling.
 */
@Service()
export class ReplyArrival {
  private readonly scroll = inject(PageScroll);
  private readonly document = inject(DOCUMENT);

  private readonly offerAt = signal<OffscreenPosition | null>(null);
  /** Where the offered reply is, while the "New reply" button is offered; null otherwise. */
  readonly offer = this.offerAt.asReadonly();

  private offeredReply: HTMLElement | null = null;

  /** Notes where the page is now, and withdraws any earlier offer. */
  begin(): void {
    this.withdraw();
    this.scroll.mark();
  }

  /**
   * Deals with a reply now on the page. `following` is what came with it under it (the
   * assistant's questions), which should be in view too.
   */
  arrived(reply: HTMLElement, following?: HTMLElement): ArrivalOutcome {
    const inView = [reply, following].every(
      (element) => element === undefined || this.scroll.isFullyInView(element),
    );
    if (inView) {
      return 'in-view';
    }
    if (!this.scroll.movedSinceMark()) {
      this.scroll.reveal(reply);
      return 'revealed';
    }
    const where = this.scroll.whereIs(reply);
    if (where === 'in-view') {
      // Partly in view, and the person chose where to look: they can see it came.
      return 'in-view';
    }
    this.offerAt.set(where);
    this.offeredReply = reply;
    // Listened to only while there is an offer, and passively: it never holds up scrolling.
    this.window?.addEventListener('scroll', this.withdrawOnceInView, { passive: true });
    return 'offered';
  }

  /** Goes to the offered reply (from the button), with the keyboard landing there too. */
  showOffered(): void {
    if (this.offeredReply !== null) {
      this.scroll.reveal(this.offeredReply, { focus: true });
    }
    this.withdraw();
  }

  /** Takes back the offer, if there is one. */
  withdraw(): void {
    this.offerAt.set(null);
    this.offeredReply = null;
    this.window?.removeEventListener('scroll', this.withdrawOnceInView);
  }

  private get window(): Window | null {
    return this.document.defaultView;
  }

  /** The person scrolled to the reply by themselves: the button has done its work. */
  private readonly withdrawOnceInView = (): void => {
    if (this.offeredReply !== null && this.scroll.whereIs(this.offeredReply) === 'in-view') {
      this.withdraw();
    }
  };
}
