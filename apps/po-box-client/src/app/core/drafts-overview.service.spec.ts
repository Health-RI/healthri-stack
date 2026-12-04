import { TestBed } from '@angular/core/testing';
import type { Draft, Template } from './chat.model';
import { DraftsOverviewService } from './drafts-overview.service';

const draft = (id: string, title: string, type: Draft['ticket_type'] = 'task'): Draft => ({
  id,
  ticket_type: type,
  title,
  fields: [],
});
const templates = [
  { ticket_type: 'task', label: 'Task' },
  { ticket_type: 'bug', label: 'Bug' },
] as Template[];

describe('DraftsOverviewService', () => {
  const build = (...args: Parameters<DraftsOverviewService['build']>) =>
    TestBed.inject(DraftsOverviewService).build(...args);

  it('sorts drafts into ready, not ready (with why) and in Jira, and counts them', () => {
    const overview = build(
      [draft('a', 'Move it'), draft('b', 'Fix the count', 'bug'), draft('c', 'Tidy')],
      { c: { key: 'IMPL-7', url: 'u' } },
      {
        checks: [
          { id: 'a', ready: true, problems: [] },
          { id: 'b', ready: false, problems: ['Actual behaviour still has a TBC'] },
          { id: 'c', ready: true, problems: [] },
        ],
        state: 'current',
      },
      templates,
    );

    expect(overview.open.map((row) => [row.id, row.status, row.typeLabel])).toEqual([
      ['a', 'ready', 'Task'],
      ['b', 'not-ready', 'Bug'],
    ]);
    expect(overview.open[1].problems).toEqual(['Actual behaviour still has a TBC']);
    expect(overview.inJira.map((row) => [row.id, row.ticket?.key])).toEqual([['c', 'IMPL-7']]);
    expect(overview.readyCount).toBe(1);
    expect(overview.notReadyCount).toBe(1);
  });

  it('claims nothing about a draft the server has not answered for yet', () => {
    const overview = build(
      [draft('a', 'Move it')],
      {},
      { checks: [], state: 'current' },
      templates,
    );

    expect(overview.open[0].status).toBe('checking');
    expect(overview.readyCount).toBe(0);
    expect(overview.notReadyCount).toBe(0);
  });

  it('keeps the conversation order and names a type it has no template for by its id', () => {
    const overview = build(
      [draft('z', 'Last', 'spike'), draft('y', 'First')],
      {},
      { checks: [], state: 'current' },
      templates,
    );
    expect(overview.open.map((row) => [row.id, row.typeLabel])).toEqual([
      ['z', 'spike'],
      ['y', 'Task'],
    ]);
  });

  it('keeps the previous answer while rechecking, and says it is being rechecked', () => {
    const overview = build(
      [draft('a', 'Move it'), draft('b', 'Just drafted')],
      {},
      { checks: [{ id: 'a', ready: true, problems: [] }], state: 'rechecking' },
      templates,
    );

    expect(overview.open.map((row) => [row.id, row.status])).toEqual([
      ['a', 'ready'],
      ['b', 'checking'],
    ]);
    expect(overview.readiness).toBe('rechecking');
  });

  it('claims no readiness for any open draft when the check failed, but still lists Jira tickets', () => {
    const overview = build(
      [draft('a', 'Move it'), draft('c', 'Done')],
      { c: { key: 'IMPL-7', url: 'u' } },
      { checks: [{ id: 'a', ready: true, problems: [] }], state: 'failed' },
      templates,
    );

    expect(overview.open.map((row) => [row.id, row.status])).toEqual([['a', 'unchecked']]);
    expect(overview.inJira.map((row) => row.id)).toEqual(['c']);
    expect(overview.readyCount).toBe(0);
    expect(overview.readiness).toBe('failed');
  });
});
