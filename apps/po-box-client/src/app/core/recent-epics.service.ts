import { Service, signal } from '@angular/core';
import type { EpicView } from './chat.model';

/**
 * The epic the person filed their last ticket under, per product, for this visit to the page.
 *
 * Tickets from one refinement nearly always go under the same epic, so the create step offers it
 * again next to the assistant's suggestion. It is only offered: the person still chooses it, as
 * with the suggestion. It lives in memory, not in the browser's storage, because it is a
 * convenience for the session at hand, and what a person can see in Jira is theirs alone.
 */
@Service()
export class RecentEpics {
  private readonly byProduct = signal<ReadonlyMap<string, EpicView>>(new Map());

  /** The epic last used for this product's tickets, if any was in this visit. */
  lastUsed(productId: string): EpicView | undefined {
    return this.byProduct().get(productId);
  }

  remember(productId: string, epic: EpicView): void {
    this.byProduct.update((epics) => new Map(epics).set(productId, epic));
  }
}
