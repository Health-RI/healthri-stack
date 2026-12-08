import { Service } from '@angular/core';
import type { Draft } from './chat.model';

/** What a reply did to one draft: added it, or changed one that was already there. */
export type DraftChangeKind = 'new' | 'updated';

export interface DraftChange {
  id: string;
  kind: DraftChangeKind;
}

/**
 * Works out which drafts a reply added or changed, so the page can point the person at them: the
 * server answers with the whole list of drafts each time, not with what it did to them.
 */
@Service()
export class DraftChanges {
  /**
   * The drafts in `after` that are not in `before` (new) or differ from their earlier version
   * (updated), in `after`'s order. A draft is the same draft when its id is: the assistant keeps
   * the id of a draft it changes. Drafts the reply removed are not listed; they are gone.
   */
  between(before: readonly Draft[], after: readonly Draft[]): DraftChange[] {
    const earlier = new Map(before.map((draft) => [draft.id, draft]));
    const changes: DraftChange[] = [];
    for (const draft of after) {
      const previous = earlier.get(draft.id);
      if (previous === undefined) {
        changes.push({ id: draft.id, kind: 'new' });
      } else if (!sameContent(previous, draft)) {
        changes.push({ id: draft.id, kind: 'updated' });
      }
    }
    return changes;
  }
}

/**
 * Whether two versions of a draft say the same thing. Compared field by field rather than as JSON:
 * a draft the person edited by hand may hold the same values with its keys in another order, or an
 * empty `text` where the server leaves it out, and that is not a change the reply made.
 */
function sameContent(a: Draft, b: Draft): boolean {
  if (
    a.ticket_type !== b.ticket_type ||
    a.title !== b.title ||
    a.fields.length !== b.fields.length
  ) {
    return false;
  }
  return a.fields.every((field) => {
    const other = b.fields.find((candidate) => candidate.key === field.key);
    if (other === undefined || (field.text ?? '') !== (other.text ?? '')) {
      return false;
    }
    const items = field.items ?? [];
    const otherItems = other.items ?? [];
    return (
      items.length === otherItems.length && items.every((item, i) => item === otherItems.at(i))
    );
  });
}
