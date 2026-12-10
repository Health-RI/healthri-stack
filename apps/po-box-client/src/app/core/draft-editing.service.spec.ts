import { TestBed } from '@angular/core/testing';
import type { Draft, Template } from './chat.model';
import { DraftEditing } from './draft-editing.service';

const template: Template = {
  ticket_type: 'task',
  label: 'Task',
  when_to_use: '',
  fields: [
    { key: 'context', label: 'Context', kind: 'text', optional: false, hint: 'Why it matters.' },
    { key: 'owner', label: 'Owner', kind: 'line', optional: true, hint: '' },
    { key: 'todo', label: 'To do', kind: 'list', optional: false, hint: 'What to do.' },
    { key: 'steps', label: 'Steps', kind: 'steps', optional: false, hint: '' },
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

describe('DraftEditing', () => {
  let editing: DraftEditing;

  beforeEach(() => {
    editing = TestBed.inject(DraftEditing);
  });

  describe('formOf', () => {
    it('has one value per template field, a list as one item per line, and empty where the draft has nothing', () => {
      const form = editing.formOf(draft, template);

      expect(form.title).toBe('Move the catalogue');
      expect([...form.values.keys()]).toEqual(['context', 'owner', 'todo', 'steps']);
      expect(form.values.get('context')).toBe('TBC: who needs it');
      expect(form.values.get('todo')).toBe('Agree the approach\nDo the work');
      expect(form.values.get('owner')).toBe('');
      expect(form.values.get('steps')).toBe('');
    });
  });

  describe('draftFrom', () => {
    it('keeps the id and type, takes the edited title, and trims text', () => {
      const form = {
        title: '  Move the catalogue to the new host  ',
        values: new Map([['context', '  Needed before the release.  ']]),
      };

      const result = editing.draftFrom(draft, template, form);

      expect(result.id).toBe('draft-1');
      expect(result.ticket_type).toBe('task');
      expect(result.title).toBe('Move the catalogue to the new host');
      expect(result.fields.find((f) => f.key === 'context')).toEqual({
        key: 'context',
        text: 'Needed before the release.',
        items: [],
      });
    });

    it('keeps the to-be-refined flag set on the card, which the form does not edit', () => {
      const flagged = { ...draft, to_be_refined: true };

      const result = editing.draftFrom(flagged, template, editing.formOf(flagged, template));

      expect(result.to_be_refined).toBe(true);
    });

    it('turns lines into items, dropping blank lines and surrounding spaces', () => {
      const form = {
        title: 'T',
        values: new Map([['todo', '  First  \n\n   \r\nSecond\n']]),
      };

      const todo = editing.draftFrom(draft, template, form).fields.find((f) => f.key === 'todo');

      expect(todo).toEqual({ key: 'todo', text: '', items: ['First', 'Second'] });
    });

    it('never puts a line break in a one-line field', () => {
      const form = { title: 'T', values: new Map([['owner', 'Data steward\n  at the hospital']]) };

      const owner = editing.draftFrom(draft, template, form).fields.find((f) => f.key === 'owner');

      expect(owner?.text).toBe('Data steward at the hospital');
    });

    it('returns exactly the template fields, in its order, with a field left empty when blanked', () => {
      const form = editing.formOf(draft, template);
      const blanked = { ...form, values: new Map(form.values).set('todo', '   ') };

      const result = editing.draftFrom(draft, template, blanked);

      expect(result.fields.map((f) => f.key)).toEqual(['context', 'owner', 'todo', 'steps']);
      expect(result.fields.find((f) => f.key === 'todo')?.items).toEqual([]);
    });

    it('round-trips an unedited draft to the same content', () => {
      const result = editing.draftFrom(draft, template, editing.formOf(draft, template));

      expect(result.title).toBe(draft.title);
      expect(result.fields.find((f) => f.key === 'context')?.text).toBe('TBC: who needs it');
      expect(result.fields.find((f) => f.key === 'todo')?.items).toEqual([
        'Agree the approach',
        'Do the work',
      ]);
    });
  });

  describe('titleProblem', () => {
    it('refuses an empty or blank title and accepts any other', () => {
      expect(editing.titleProblem('')).toBe('The ticket needs a title');
      expect(editing.titleProblem('   ')).toBe('The ticket needs a title');
      expect(editing.titleProblem('Move it')).toBeNull();
    });
  });

  describe('hintOf', () => {
    it('says how a list is written, and leaves a text hint alone', () => {
      expect(editing.hintOf(template.fields[2])).toBe('What to do. One item per line.');
      expect(editing.hintOf(template.fields[3])).toBe('One item per line.');
      expect(editing.hintOf(template.fields[0])).toBe('Why it matters.');
    });

    it('ends a hint without a full stop before adding how a list is written', () => {
      const spec = { ...template.fields[2], hint: 'concrete steps, one per item' };
      expect(editing.hintOf(spec)).toBe('concrete steps, one per item. One item per line.');
    });
  });
});
