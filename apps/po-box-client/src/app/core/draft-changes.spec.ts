import { TestBed } from '@angular/core/testing';
import type { Draft, DraftField } from './chat.model';
import { DraftChanges } from './draft-changes';

function draft(id: string, title: string, fields: DraftField[] = []): Draft {
  return { id, ticket_type: 'task', title, fields };
}

const context = (text: string): DraftField => ({ key: 'context', text, items: [] });
const todo = (...items: string[]): DraftField => ({ key: 'todo', text: '', items });

describe('DraftChanges', () => {
  const changes = (before: Draft[], after: Draft[]) => [
    ...TestBed.inject(DraftChanges).between(before, after),
  ];

  it('marks a draft that was not there before as new', () => {
    expect(changes([], [draft('a', 'Move hosting')])).toEqual([['a', 'new']]);
  });

  it('marks a draft whose title or field text changed as updated', () => {
    const before = [draft('a', 'Move hosting', [context('Soon')]), draft('b', 'Fix count')];
    const after = [draft('a', 'Move hosting', [context('Now')]), draft('b', 'Fix the count')];
    expect(changes(before, after)).toEqual([
      ['a', 'updated'],
      ['b', 'updated'],
    ]);
  });

  it('marks a draft whose type changed as updated', () => {
    const bug: Draft = { ...draft('a', 'Count'), ticket_type: 'bug' };
    expect(changes([draft('a', 'Count')], [bug])).toEqual([['a', 'updated']]);
  });

  it('marks a draft whose list items changed, moved, came or went as updated', () => {
    const before = [draft('a', 'Plan', [todo('Agree', 'Do')])];
    for (const items of [
      ['Agree', 'Build'],
      ['Do', 'Agree'],
      ['Agree', 'Do', 'Check'],
      ['Agree'],
    ]) {
      expect(changes(before, [draft('a', 'Plan', [todo(...items)])])).toEqual([['a', 'updated']]);
    }
  });

  it('marks a draft that gained or lost a field as updated', () => {
    const before = [draft('a', 'Plan', [context('Soon')])];
    expect(changes(before, [draft('a', 'Plan', [context('Soon'), todo('Do')])])).toEqual([
      ['a', 'updated'],
    ]);
    expect(changes(before, [draft('a', 'Plan', [])])).toEqual([['a', 'updated']]);
  });

  it('does not count a different key order or an omitted empty value as a change', () => {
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
    expect(changes([edited], [fromServer])).toEqual([]);
  });

  it('leaves out drafts the reply did not touch, and drafts it removed', () => {
    const before = [draft('a', 'Move hosting'), draft('b', 'Fix count')];
    expect(changes(before, [draft('a', 'Move hosting')])).toEqual([]);
  });

  it("lists changes in the order of the reply's drafts", () => {
    const before = [draft('a', 'Move hosting')];
    const after = [draft('c', 'New one'), draft('a', 'Move hosting, soon')];
    expect(changes(before, after)).toEqual([
      ['c', 'new'],
      ['a', 'updated'],
    ]);
  });
});
