import { TestBed } from '@angular/core/testing';
import type { Draft, Template } from '../../core/chat.model';
import { DraftEditor } from './draft-editor';

const template: Template = {
  ticket_type: 'task',
  label: 'Task',
  when_to_use: '',
  fields: [
    { key: 'context', label: 'Context', kind: 'text', optional: false, hint: 'Why it matters.' },
    { key: 'owner', label: 'Owner', kind: 'line', optional: true, hint: '' },
    { key: 'todo', label: 'To do', kind: 'list', optional: false, hint: 'What to do.' },
  ],
};

const draft: Draft = {
  id: 'draft-1',
  ticket_type: 'task',
  title: 'Move the catalogue',
  fields: [
    { key: 'context', text: 'TBC: who needs it', items: [] },
    { key: 'todo', text: '', items: ['Agree the approach', 'Do the work'] },
  ],
};

describe('DraftEditor', () => {
  function render() {
    const fixture = TestBed.createComponent(DraftEditor);
    fixture.componentRef.setInput('draft', draft);
    fixture.componentRef.setInput('template', template);
    fixture.detectChanges();
    const saved: Draft[] = [];
    let cancelled = 0;
    fixture.componentInstance.saved.subscribe((d) => saved.push(d));
    fixture.componentInstance.cancelled.subscribe(() => cancelled++);
    const host = fixture.nativeElement as HTMLElement;

    /** The input or textarea whose label starts with `label`. */
    const control = (label: string): HTMLInputElement | HTMLTextAreaElement => {
      const found = [...host.querySelectorAll('label')].find((l) =>
        l.textContent.trim().startsWith(label),
      );
      const element = found ? host.querySelector(`#${found.htmlFor}`) : null;
      if (!element) {
        throw new Error(`no control labelled ${label}`);
      }
      return element as HTMLInputElement | HTMLTextAreaElement;
    };
    const type = (label: string, value: string): void => {
      const element = control(label);
      element.value = value;
      element.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const button = (name: string): HTMLButtonElement => {
      const found = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
      if (!found) {
        throw new Error(`no button ${name}`);
      }
      return found;
    };
    return { fixture, host, saved, cancelled: () => cancelled, control, type, button };
  }

  it('starts from the draft: its title, and one control per template field, in order', () => {
    const { host, control } = render();

    const labels = [...host.querySelectorAll('label')].map((l) => l.textContent.trim());
    expect(labels).toEqual(['Title *', 'Context *', 'Owner', 'To do *']);
    expect(control('Title').value).toBe('Move the catalogue');
    expect(control('Context').value).toBe('TBC: who needs it');
    expect(control('To do').value).toBe('Agree the approach\nDo the work');
    expect(control('Owner').tagName).toBe('INPUT');
    expect(control('Context').tagName).toBe('TEXTAREA');
  });

  it('says how a list is written', () => {
    expect(render().host.textContent).toContain('One item per line.');
  });

  it('saves what was typed, as a draft with the same id and type, and changes nothing before that', () => {
    const { type, button, saved } = render();

    type('Title', 'Move the catalogue to the new host');
    type('Context', 'Needed before the March release.');
    type('To do', 'Agree the approach\n\nDo the work, then check it\n');
    expect(saved).toEqual([]);
    button('Save').click();

    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe('draft-1');
    expect(saved[0].ticket_type).toBe('task');
    expect(saved[0].title).toBe('Move the catalogue to the new host');
    expect(saved[0].fields.find((f) => f.key === 'context')?.text).toBe(
      'Needed before the March release.',
    );
    expect(saved[0].fields.find((f) => f.key === 'todo')?.items).toEqual([
      'Agree the approach',
      'Do the work, then check it',
    ]);
  });

  it('will not save without a title, and says why', () => {
    const { fixture, host, type, button, saved } = render();

    type('Title', '   ');

    expect(host.textContent).toContain('The ticket needs a title');
    expect(button('Save').disabled).toBe(true);
    host.querySelector('form')?.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(saved).toEqual([]);
  });

  it('cancels without saving', () => {
    const { button, saved, cancelled, type } = render();

    type('Title', 'Something else');
    button('Cancel').click();

    expect(cancelled()).toBe(1);
    expect(saved).toEqual([]);
  });
});
