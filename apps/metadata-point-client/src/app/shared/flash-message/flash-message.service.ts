import { Service } from '@angular/core';

/**
 * A one-time message handed to the next page: "Saved" after an edit that lands back on the record.
 * Held here rather than in the URL, so reloading the page or sharing its link does not bring the
 * message back.
 */
@Service()
export class FlashMessageService {
  private pending: string | null = null;

  /** Leaves `message` for the next page that shows flash messages. */
  show(message: string): void {
    this.pending = message;
  }

  /** The waiting message, if any; reading it clears it. */
  take(): string | null {
    const message = this.pending;
    this.pending = null;
    return message;
  }
}
