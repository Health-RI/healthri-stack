import { TestBed } from '@angular/core/testing';
import type { SourceReport } from '../search-fields.model';
import { SourceStatusList } from './source-status-list';

describe('SourceStatusList', () => {
  it('shows every source with its status, and the sources behind a nested catalog under it', () => {
    const reports: SourceReport[] = [
      {
        id: '1',
        label: 'Nested',
        status: 'answered',
        children: [
          { id: '2', label: 'Alpha', status: 'answered', children: [] },
          { id: '3', label: 'Beta', status: 'timed_out', children: [] },
        ],
      },
      { id: '4', label: 'Gamma', status: 'failed', children: [] },
    ];
    const fixture = TestBed.createComponent(SourceStatusList);
    fixture.componentRef.setInput('reports', reports);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const nested = root.querySelector('li fc-source-status-list');
    expect(nested?.textContent).toContain('Alpha');
    expect(nested?.textContent).toContain('Timed out');
    expect(root.textContent).toContain('Gamma');
    expect(root.textContent).toContain('Failed');
  });
});
