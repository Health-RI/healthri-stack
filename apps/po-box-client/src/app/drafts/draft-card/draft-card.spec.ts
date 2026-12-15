import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type {
  CreatedTicket,
  DifficultyLevel,
  Draft,
  DraftReadiness,
  Template,
} from '../../core/chat.model';
import type { ReadinessState } from '../../core/drafts-overview.service';
import type { Product } from '../../core/product.model';
import { DraftCard } from './draft-card';

const product: Product = {
  id: 'a',
  name: 'A',
  summary: 's',
  kind: 'product',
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
  function render(
    created?: CreatedTicket,
    readiness?: DraftReadiness,
    readinessState: ReadinessState = 'current',
  ): HTMLElement {
    return renderFixture(created, readiness, readinessState).nativeElement as HTMLElement;
  }

  function renderFixture(
    created?: CreatedTicket,
    readiness?: DraftReadiness,
    readinessState: ReadinessState = 'current',
  ) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(DraftCard);
    fixture.componentRef.setInput('product', product);
    fixture.componentRef.setInput('draft', draft);
    fixture.componentRef.setInput('template', template);
    fixture.componentRef.setInput('created', created);
    fixture.componentRef.setInput('readiness', readiness);
    fixture.componentRef.setInput('readinessState', readinessState);
    fixture.detectChanges();
    return fixture;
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

  describe('story points', () => {
    const levels: DifficultyLevel[] = [
      { points: 1, moving_parts: { min: 1, max: 1 } },
      { points: 3, moving_parts: { min: 2, max: 3 } },
      { points: 7, moving_parts: { min: 4, max: null } },
    ];
    const story: Draft = {
      ...draft,
      ticket_type: 'story',
      story_points: { value: 3, reason: '2 moving parts: po-box-server, po-box-client.' },
    };

    function renderStory(
      overrides: Partial<Draft> = {},
      difficulty: DifficultyLevel[] = levels,
      created?: CreatedTicket,
    ) {
      const fixture = renderFixture(created);
      fixture.componentRef.setInput('draft', { ...story, ...overrides });
      fixture.componentRef.setInput('difficulty', difficulty);
      fixture.detectChanges();
      return fixture;
    }

    const picker = (host: HTMLElement) =>
      host.querySelector<HTMLSelectElement>('.draft__points select');

    it('offers every level by its points, selects the draft’s points and shows the reason', () => {
      const host = renderStory().nativeElement as HTMLElement;

      expect(host.querySelector('.draft__points label')?.textContent).toContain('Story points');
      const options = [...(picker(host)?.options ?? [])].map((option) => option.textContent.trim());
      expect(options).toEqual(['1', '3', '7']);
      expect(picker(host)?.value).toBe('3');
      expect(host.querySelector('.draft__points-reason')?.textContent).toContain(
        '2 moving parts: po-box-server, po-box-client.',
      );
    });

    it('has an info icon beside the label', () => {
      const host = renderStory().nativeElement as HTMLElement;

      expect(
        host.querySelector('.draft__points button[aria-label="What the story points mean"]'),
      ).not.toBeNull();
    });

    it('has no info icon once the story is in Jira, as the picker is gone too', () => {
      const host = renderStory({}, levels, {
        key: 'IMPL-100',
        url: 'https://jira.example/IMPL-100',
      }).nativeElement as HTMLElement;

      expect(host.querySelector('pob-points-info')).toBeNull();
    });

    it('says a story is not estimated yet when it has no points, and shows no reason', () => {
      const host = renderStory({ story_points: undefined }).nativeElement as HTMLElement;

      expect(picker(host)?.selectedOptions[0].textContent).toContain('Not estimated yet');
      expect(host.querySelector('.draft__points-reason')).toBeNull();
    });

    it('shows no points picker for a task', () => {
      expect(picker(renderStory({ ticket_type: 'task' }).nativeElement as HTMLElement)).toBeNull();
    });

    it('shows no points picker before the matrix has loaded', () => {
      expect(picker(renderStory({}, []).nativeElement as HTMLElement)).toBeNull();
    });

    it('hands the picked value over, without opening the editor', () => {
      const fixture = renderStory();
      const picked: number[] = [];
      const editing: boolean[] = [];
      fixture.componentInstance.storyPointsChanged.subscribe((value) => picked.push(value));
      fixture.componentInstance.editingChanged.subscribe((value) => editing.push(value));

      const select = picker(fixture.nativeElement as HTMLElement);
      if (select === null) {
        throw new Error('the story has no points picker');
      }
      select.value = '7';
      select.dispatchEvent(new Event('change'));

      expect(picked).toEqual([7]);
      expect(editing).toEqual([]);
    });

    it('shows the points as plain text, not a picker, once the story is in Jira', () => {
      const fixture = renderStory({}, levels, {
        key: 'IMPL-100',
        url: 'https://jira.example/IMPL-100',
      });
      const host = fixture.nativeElement as HTMLElement;
      [...host.querySelectorAll('button')]
        .find((b) => b.textContent.includes('Show what was sent'))
        ?.click();
      fixture.detectChanges();

      expect(picker(host)).toBeNull();
      expect(host.querySelector('.draft__points-sent')?.textContent).toContain('Story points: 3');
    });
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

  describe('editing by hand', () => {
    function renderCard(created?: CreatedTicket) {
      TestBed.configureTestingModule({
        providers: [provideHttpClient(), provideHttpClientTesting()],
      });
      const fixture = TestBed.createComponent(DraftCard);
      fixture.componentRef.setInput('product', product);
      fixture.componentRef.setInput('draft', draft);
      fixture.componentRef.setInput('template', template);
      fixture.componentRef.setInput('created', created);
      fixture.detectChanges();
      const edited: Draft[] = [];
      const changes: boolean[] = [];
      fixture.componentInstance.edited.subscribe((d) => edited.push(d));
      // The panel's part: the card only asks, the conversation says which drafts are open.
      fixture.componentInstance.editingChanged.subscribe((open) => {
        changes.push(open);
        fixture.componentRef.setInput('editing', open);
      });
      const host = fixture.nativeElement as HTMLElement;
      const button = (name: string) =>
        [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
      return { fixture, host, edited, changes, button };
    }

    it('offers Edit on a draft, named after it, and not on one already created in Jira', () => {
      const { button } = renderCard();
      expect(button('Edit')?.getAttribute('aria-label')).toBe('Edit Move the catalogue');

      TestBed.resetTestingModule();
      const created = renderCard({ key: 'IMPL-1', url: 'https://jira.example/browse/IMPL-1' });
      expect(created.button('Edit')).toBeUndefined();
    });

    it('swaps the read-only view for the form and says it is open, without creating or discarding', () => {
      const { fixture, host, button, changes } = renderCard();

      button('Edit')?.click();
      fixture.detectChanges();

      expect(changes).toEqual([true]);
      expect(host.querySelector('form')).not.toBeNull();
      expect(host.querySelector('dl')).toBeNull();
      expect(host.textContent).not.toContain('Create in Jira');
      expect(host.textContent).not.toContain('Discard this draft');
    });

    it('hands over the edited draft on Save and goes back to the read-only view', () => {
      const { fixture, host, button, edited, changes } = renderCard();
      button('Edit')?.click();
      fixture.detectChanges();

      const title = host.querySelector<HTMLInputElement>('input[type="text"]');
      if (!title) {
        throw new Error('no title input');
      }
      title.value = 'Move the catalogue, faster';
      title.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      button('Save')?.click();
      fixture.detectChanges();

      expect(edited.map((d) => d.title)).toEqual(['Move the catalogue, faster']);
      expect(changes).toEqual([true, false]);
      expect(host.querySelector('form')).toBeNull();
      expect(host.querySelector('dl')).not.toBeNull();
    });

    it('shows the form when it is told it is being edited, without a click on Edit', () => {
      // This is how the personal-data warning opens the draft that holds the data.
      const { fixture, host, changes } = renderCard();

      fixture.componentRef.setInput('editing', true);
      fixture.detectChanges();

      expect(host.querySelector('form')).not.toBeNull();
      expect(host.querySelector('dl')).toBeNull();
      expect(changes).toEqual([]);
    });

    it('drops the edit on Cancel: nothing handed over, the draft as it was', () => {
      const { fixture, host, button, edited, changes } = renderCard();
      button('Edit')?.click();
      fixture.detectChanges();

      button('Cancel')?.click();
      fixture.detectChanges();

      expect(edited).toEqual([]);
      expect(changes).toEqual([true, false]);
      expect(host.querySelector('h3')?.textContent).toContain('Move the catalogue');
    });
  });

  describe('whether it is ready', () => {
    it('says so, before the person opens the create step', () => {
      const host = render(undefined, { id: 'draft-1', ready: true, problems: [] });
      expect(host.textContent).toContain('Ready to create');
    });

    it('lists what is missing, in the words the server gives', () => {
      const host = render(undefined, {
        id: 'draft-1',
        ready: false,
        problems: ['Context still has a TBC: fill in what is missing', 'Steps is empty'],
      });
      expect(host.textContent).toContain('Not ready yet:');
      expect(host.textContent).toContain('Context still has a TBC');
      expect(host.textContent).toContain('Steps is empty');
    });

    it('claims nothing while the server has not answered', () => {
      const host = render();
      expect(host.textContent).toContain('Checking whether it is ready');
      expect(host.textContent).not.toContain('Ready to create');
    });

    it('keeps showing the previous answer while a change is checked again, and says so', () => {
      const host = render(undefined, { id: 'draft-1', ready: true, problems: [] }, 'rechecking');
      expect(host.textContent).toContain('Ready to create');
      expect(host.textContent).toContain('Checking again after the change');
      expect(host.querySelector('.draft__readiness--stale')).not.toBeNull();
    });

    it('says the check failed, claims no readiness, and offers to retry', () => {
      const fixture = renderFixture(
        undefined,
        { id: 'draft-1', ready: true, problems: [] },
        'failed',
      );
      const host = fixture.nativeElement as HTMLElement;
      const retried: unknown[] = [];
      fixture.componentInstance.recheck.subscribe(() => retried.push(true));

      expect(host.textContent).toContain("Couldn't check whether it is ready.");
      expect(host.textContent).not.toContain('Ready to create');
      [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry')?.click();
      expect(retried).toHaveLength(1);
    });

    it('says nothing about readiness once the draft is in Jira', () => {
      const host = render(
        { key: 'IMPL-7', url: 'u' },
        { id: 'draft-1', ready: true, problems: [] },
      );
      expect(host.textContent).not.toContain('Ready to create');
      expect(host.textContent).not.toContain('Checking');
    });
  });

  it('folds the fields of a draft already in Jira, and shows them on request', () => {
    const host = render({ key: 'IMPL-7', url: 'u' });
    expect(host.querySelector('dl')).toBeNull();
    expect(host.textContent).toContain('IMPL-7');

    const show = [...host.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Show what was sent to Jira'),
    );
    expect(show?.getAttribute('aria-expanded')).toBe('false');
    show?.click();
    TestBed.tick();

    expect(host.querySelector('dl')).not.toBeNull();
    const hide = [...host.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Hide what was sent'),
    );
    expect(hide?.getAttribute('aria-expanded')).toBe('true');
  });

  describe('what the latest reply did to it', () => {
    it('shows no mark on a draft the reply did not touch', () => {
      const host = render();
      expect(host.querySelector('.draft__change')).toBeNull();
      expect(host.querySelector('.draft__flash')).toBeNull();
    });

    it('marks a draft the reply added as new, and one it changed as updated', () => {
      const fixture = renderFixture();
      const host = fixture.nativeElement as HTMLElement;
      fixture.componentRef.setInput('highlight', { kind: 'new', seq: 1 });
      fixture.detectChanges();
      expect(host.querySelector('.draft__change')?.textContent.trim()).toBe('New');

      fixture.componentRef.setInput('highlight', { kind: 'updated', seq: 2 });
      fixture.detectChanges();
      expect(host.querySelector('.draft__change')?.textContent.trim()).toBe('Updated');
    });

    it('highlights the card afresh for each reply that changes it', () => {
      const fixture = renderFixture();
      const host = fixture.nativeElement as HTMLElement;
      fixture.componentRef.setInput('highlight', { kind: 'updated', seq: 1 });
      fixture.detectChanges();
      const first = host.querySelector('.draft__flash');
      expect(first).not.toBeNull();

      fixture.componentRef.setInput('highlight', { kind: 'updated', seq: 2 });
      fixture.detectChanges();
      const second = host.querySelector('.draft__flash');
      expect(second).not.toBeNull();
      // A new element, so its fade-out animation starts again.
      expect(second).not.toBe(first);
    });
  });

  it('puts Create and Discard on one row, and Discard under the create step once it is open', () => {
    const fixture = renderFixture();
    const host = fixture.nativeElement as HTMLElement;
    const actions = host.querySelector('.draft__actions');
    const buttons = [...(actions?.querySelectorAll('button') ?? [])].map((b) =>
      b.textContent.trim(),
    );
    expect(buttons).toEqual(['Create in Jira…', 'Discard this draft']);
    expect(actions?.classList).not.toContain('draft__actions--stacked');

    [...host.querySelectorAll('button')]
      .find((b) => b.textContent.includes('Create in Jira'))
      ?.click();
    fixture.detectChanges();
    expect(actions?.classList).toContain('draft__actions--stacked');
  });
});
