import { TestBed } from '@angular/core/testing';
import { RecentEpics } from './recent-epics.service';

describe('RecentEpics', () => {
  it('remembers the last epic per product, and nothing for a product not used yet', () => {
    const recent = TestBed.inject(RecentEpics);
    recent.remember('alpha', { key: 'IMPL-1', summary: 'Metadata automation' });
    recent.remember('alpha', { key: 'IMPL-2', summary: 'XNAT to FAIR Data Point' });
    recent.remember('beta', { key: 'FDP-1', summary: 'FAIR Data Point client' });

    expect(recent.lastUsed('alpha')?.key).toBe('IMPL-2');
    expect(recent.lastUsed('beta')?.key).toBe('FDP-1');
    expect(recent.lastUsed('gamma')).toBeUndefined();
  });
});
