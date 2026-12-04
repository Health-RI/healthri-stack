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
  readiness: 'current',
};

describe('DraftsOverview', () => {
  function render(view: Overview = overview) {
    const fixture = TestBed.createComponent(DraftsOverview);
    fixture.componentRef.setInput('overview', view);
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

  it('says the answer is being rechecked while a changed draft is checked again', () => {
    const text = (
      render({ ...overview, readiness: 'rechecking' }).nativeElement as HTMLElement
    ).textContent.replace(/\s+/g, ' ');

    expect(text).toContain('1 in Jira · checking…');
  });

  it('says the check failed, claims no counts, and offers to retry', () => {
    const fixture = render({
      ...overview,
      open: [{ id: 'a', title: 'Move it', typeLabel: 'Task', status: 'unchecked', problems: [] }],
      readyCount: 0,
      notReadyCount: 0,
      readiness: 'failed',
    });
    const element = fixture.nativeElement as HTMLElement;
    const retried: unknown[] = [];
    fixture.componentInstance.retry.subscribe(() => retried.push(true));

    const text = element.textContent.replace(/\s+/g, ' ');
    expect(text).toContain("Couldn't check whether the drafts are ready.");
    expect(text).toContain('Move it Not checked');
    expect(text).not.toContain('ready to create');
    [...element.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry')?.click();
    expect(retried).toHaveLength(1);
  });
});
