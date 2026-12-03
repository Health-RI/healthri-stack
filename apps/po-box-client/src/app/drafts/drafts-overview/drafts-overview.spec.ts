import { TestBed } from '@angular/core/testing';
import type { Overview } from '../../core/drafts-overview.service';
import { DraftsOverview } from './drafts-overview';

const overview: Overview = {
  open: [
    { id: 'a', title: 'Move it', typeLabel: 'Task', status: 'ready', problems: [] },
    {
      id: 'b',
      title: 'Fix the count',
      typeLabel: 'Bug',
      status: 'not-ready',
      problems: ['Actual behaviour still has a TBC', 'Impact is empty'],
    },
    { id: 'c', title: 'Tidy', typeLabel: 'Task', status: 'checking', problems: [] },
  ],
  inJira: [
    {
      id: 'd',
      title: 'Done one',
      typeLabel: 'Task',
      status: 'in-jira',
      problems: [],
      ticket: { key: 'IMPL-7', url: 'u' },
    },
  ],
  readyCount: 1,
  notReadyCount: 1,
};

describe('DraftsOverview', () => {
  function render() {
    const fixture = TestBed.createComponent(DraftsOverview);
    fixture.componentRef.setInput('overview', overview);
    fixture.detectChanges();
    return fixture;
  }

  it('says per draft whether it is ready, why not, or where it is in Jira, with the totals', () => {
    const text = (render().nativeElement as HTMLElement).textContent.replace(/\s+/g, ' ');

    expect(text).toContain('1 ready to create · 1 not ready yet · 1 in Jira');
    expect(text).toContain('Move it Ready to create');
    expect(text).toContain('Not ready: Actual behaviour still has a TBC (and 1 more)');
    expect(text).toContain('Tidy Checking…');
    expect(text).toContain('In Jira as IMPL-7');
    expect(text).toContain('“TBC” means to be confirmed');
  });

  it('asks to jump to the draft the person picks', () => {
    const fixture = render();
    const jumped: string[] = [];
    fixture.componentInstance.jump.subscribe((id) => jumped.push(id));

    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')];
    buttons[1].click();
    buttons[3].click();

    expect(jumped).toEqual(['b', 'd']);
  });
});
