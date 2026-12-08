import { TestBed } from '@angular/core/testing';
import type { Draft } from './chat.model';
import { DraftChanges } from './draft-changes';

function draft(id: string, title: string, text = 'Some context'): Draft {
  return { id, ticket_type: 'task', title, fields: [{ key: 'context', text, items: [] }] };
}

describe('DraftChanges', () => {
  const changes = () => TestBed.inject(DraftChanges);

  it('marks a draft that was not there before as new', () => {
    expect(changes().between([], [draft('a', 'Move hosting')])).toEqual([{ id: 'a', kind: 'new' }]);
  });

  it('marks a draft whose title or fields changed as updated', () => {
    const before = [draft('a', 'Move hosting'), draft('b', 'Fix count')];
    const after = [draft('a', 'Move hosting', 'Now with the details'), draft('b', 'Fix the count')];
    expect(changes().between(before, after)).toEqual([
      { id: 'a', kind: 'updated' },
      { id: 'b', kind: 'updated' },
    ]);
  });

  it('does not count a different key order or an omitted empty text as a change', () => {
    const edited: Draft = {
      title: 'Move hosting',
      id: 'a',
      ticket_type: 'task',
      fields: [
        { items: [], text: 'Some context', key: 'context' },
        { key: 'owner', text: '', items: [] },
      ],
    };
    const fromServer: Draft = {
      id: 'a',
      ticket_type: 'task',
      title: 'Move hosting',
      fields: [
        { key: 'context', text: 'Some context' },
        { key: 'owner', items: [] },
      ],
    };
    expect(changes().between([edited], [fromServer])).toEqual([]);
  });

  it('leaves out drafts the reply did not touch, and drafts it removed', () => {
    const before = [draft('a', 'Move hosting'), draft('b', 'Fix count')];
    expect(changes().between(before, [draft('a', 'Move hosting')])).toEqual([]);
  });

  it("lists changes in the order of the reply's drafts", () => {
    const before = [draft('a', 'Move hosting')];
    const after = [draft('c', 'New one'), draft('a', 'Move hosting, soon')];
    expect(changes().between(before, after)).toEqual([
      { id: 'c', kind: 'new' },
      { id: 'a', kind: 'updated' },
    ]);
  });
});
