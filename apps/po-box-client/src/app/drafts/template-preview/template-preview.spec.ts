import { TestBed } from '@angular/core/testing';
import type { Template } from '../../core/chat.model';
import { TemplatePreview } from './template-preview';

const templates: Template[] = [
  {
    ticket_type: 'task',
    label: 'Task',
    when_to_use: 'A known piece of work.',
    fields: [
      { key: 'context', label: 'Context', kind: 'text', optional: false, hint: 'why it is needed' },
      { key: 'todo', label: 'To do', kind: 'list', optional: false, hint: 'concrete steps' },
    ],
  },
  {
    ticket_type: 'bug',
    label: 'Bug',
    when_to_use: 'Behaviour deviates.',
    fields: [
      { key: 'fix', label: 'Possible solution', kind: 'text', optional: true, hint: 'if known' },
    ],
  },
];

describe('TemplatePreview', () => {
  function render(): HTMLElement {
    const fixture = TestBed.createComponent(TemplatePreview);
    fixture.componentRef.setInput('templates', templates);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the first type with each of its fields and what goes in it', () => {
    const text = render().textContent;
    expect(text).toContain('A known piece of work.');
    expect(text).toContain('Context');
    expect(text).toContain('why it is needed');
    expect(text).toContain('To do');
    expect(text).not.toContain('Possible solution');
  });

  it('switches to another type and marks an optional field', () => {
    const host = render();
    const bug = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Bug');
    bug?.click();
    TestBed.tick();

    const text = host.textContent;
    expect(text).toContain('Possible solution');
    expect(text).toContain('optional');
    expect(text).not.toContain('why it is needed');
    expect(bug?.getAttribute('aria-pressed')).toBe('true');
  });
});
