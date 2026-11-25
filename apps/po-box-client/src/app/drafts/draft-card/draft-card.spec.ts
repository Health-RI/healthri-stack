import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { CreatedTicket, Draft, Template } from '../../core/chat.model';
import type { Product } from '../../core/product.model';
import { DraftCard } from './draft-card';

const product: Product = {
  id: 'a',
  name: 'A',
  project_key: 'IMPL',
  board_id: 41,
  ticket_types: ['task'],
};

const template: Template = {
  ticket_type: 'task',
  label: 'Task',
  when_to_use: '',
  fields: [
    { key: 'context', label: 'Context', kind: 'text', optional: false, hint: '' },
    { key: 'todo', label: 'To do', kind: 'list', optional: false, hint: '' },
    { key: 'steps', label: 'Steps', kind: 'steps', optional: false, hint: '' },
    { key: 'solution', label: 'Possible solution', kind: 'text', optional: true, hint: '' },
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

describe('DraftCard', () => {
  function render(created?: CreatedTicket): HTMLElement {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(DraftCard);
    fixture.componentRef.setInput('product', product);
    fixture.componentRef.setInput('draft', draft);
    fixture.componentRef.setInput('template', template);
    fixture.componentRef.setInput('created', created);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('lays the draft out by its template, in the template order', () => {
    const host = render();
    const labels = [...host.querySelectorAll('dt')].map((dt) => dt.textContent.trim());
    expect(labels).toEqual(['Context', 'To do', 'Steps', 'Possible solution']);
    expect(host.querySelector('h3')?.textContent).toContain('Move the catalogue');
    expect([...host.querySelectorAll('li')].map((li) => li.textContent.trim())).toEqual([
      'Agree the approach',
      'Do the work',
    ]);
  });

  it('says what is missing, and that an optional field is not needed', () => {
    const text = render().textContent;
    expect(text).toContain('Not filled in yet');
    expect(text).toContain('Not needed');
  });

  it('highlights a field that still says TBC and no other', () => {
    const fields = [...render().querySelectorAll('.draft__field')];
    const flagged = fields.filter((f) => f.classList.contains('draft__field--unknown'));
    expect(flagged).toHaveLength(1);
    expect(flagged[0].textContent).toContain('Context');
  });

  it('offers to create it in Jira while it is only a draft', () => {
    const text = render().textContent;
    expect(text).toContain('Create in Jira');
    expect(text).toContain('Discard this draft');
  });

  it('links to the Jira ticket once created, and offers no second creation', () => {
    const host = render({ key: 'IMPL-100', url: 'https://jira.example/browse/IMPL-100' });
    const link = host.querySelector('a');
    expect(link?.textContent).toBe('IMPL-100');
    expect(link?.getAttribute('href')).toBe('https://jira.example/browse/IMPL-100');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(host.textContent).not.toContain('Create in Jira…');
    expect(host.textContent).not.toContain('Discard this draft');
  });
});
