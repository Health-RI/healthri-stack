import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CatalogEditing } from '../../core/catalog-editing.service';
import {
  JIRA_HELP_NOTE,
  type EntryForm,
  type FieldProblem,
  type ProductKind,
} from '../../core/catalog.model';
import { CatalogForm } from './catalog-form';

describe('CatalogForm', () => {
  let editing: CatalogEditing;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    editing = TestBed.inject(CatalogEditing);
  });

  async function render(
    kind: ProductKind,
    options: { problems?: FieldProblem[]; error?: string; initial?: EntryForm } = {},
  ): Promise<ComponentFixture<CatalogForm>> {
    const fixture = TestBed.createComponent(CatalogForm);
    fixture.componentRef.setInput('initial', options.initial ?? editing.blank(kind));
    fixture.componentRef.setInput('problems', options.problems ?? []);
    fixture.componentRef.setInput('error', options.error ?? null);
    await fixture.whenStable();
    return fixture;
  }

  const root = (fixture: ComponentFixture<CatalogForm>) => fixture.nativeElement as HTMLElement;

  function type(fixture: ComponentFixture<CatalogForm>, label: string, value: string): void {
    const input = control(fixture, label);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  function control(
    fixture: ComponentFixture<CatalogForm>,
    label: string,
  ): HTMLInputElement | HTMLTextAreaElement {
    const found = Array.from(root(fixture).querySelectorAll('label')).find(
      (candidate) => candidate.textContent.replace('*', '').trim() === label,
    );
    const id = found?.getAttribute('for');
    const element = id ? root(fixture).querySelector(`[id="${id}"]`) : null;
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
      throw new Error(`no input labelled ${label}`);
    }
    return element;
  }

  function button(fixture: ComponentFixture<CatalogForm>, name: RegExp): HTMLButtonElement {
    const found = Array.from(root(fixture).querySelectorAll('button')).find((candidate) =>
      name.test(candidate.textContent),
    );
    if (!found) {
      throw new Error(`no button ${name.source}`);
    }
    return found;
  }

  describe.each<ProductKind>(['product', 'project'])('as a %s', (kind) => {
    it('shows a hint that says what to fill in beside every input', async () => {
      const fixture = await render(kind);

      const inputs = Array.from(root(fixture).querySelectorAll('input, textarea, select'));
      expect(inputs.length).toBeGreaterThan(8);
      for (const input of inputs) {
        const group = input.closest('ui-form-field, .catalog-repository__option');
        const hint = group?.querySelector('.field-hint')?.textContent.trim();
        expect({ input: input.outerHTML.slice(0, 60), hint: hint?.length ?? 0 }).toEqual({
          input: input.outerHTML.slice(0, 60),
          hint: expect.any(Number) as number,
        });
        expect(hint?.length ?? 0).toBeGreaterThan(20);
      }
    });
  });

  it('explains the id and the Jira project key in words for someone who does not know the terms', async () => {
    const fixture = await render('product');
    const hints = Array.from(root(fixture).querySelectorAll('.field-hint')).map(
      (hint) => hint.textContent,
    );

    expect(hints.find((hint) => hint.includes('short lowercase name without spaces'))).toBeTruthy();
    expect(
      hints.find((hint) => hint.includes('short upper-case code of the Jira project')),
    ).toBeTruthy();
  });

  it('shows the note about asking the Implementation Team beside the board inputs', async () => {
    const fixture = await render('product');

    const jira = Array.from(root(fixture).querySelectorAll('fieldset')).find((section) =>
      section.querySelector('legend')?.textContent.includes('Boards'),
    );
    expect(jira?.textContent).toContain(JIRA_HELP_NOTE);
  });

  it('shows the note again, in the alert, when a save failed on a Jira input', async () => {
    const fixture = await render('product', {
      problems: [
        {
          field: 'jira_projects[0].project_key',
          message: 'The Jira project key is the short code.',
        },
      ],
    });

    const alert = root(fixture).querySelector('ui-banner');
    expect(alert?.textContent).toContain('Not saved');
    expect(alert?.textContent).toContain(JIRA_HELP_NOTE);
  });

  it('does not repeat the note in the alert when the failure was not about Jira', async () => {
    const fixture = await render('product', {
      problems: [{ field: 'id', message: 'Another product or project already has the id x.' }],
    });

    expect(root(fixture).querySelector('ui-banner')?.textContent).not.toContain(JIRA_HELP_NOTE);
  });

  it('puts each message beside the input it names and not in the alert', async () => {
    const fixture = await render('project', {
      problems: [
        { field: 'id', message: 'Another product or project already has the id x.' },
        { field: 'repositories[0].repo', message: 'x/y is not in an allowed GitHub organisation.' },
      ],
    });

    const errors = Array.from(root(fixture).querySelectorAll('.field-error')).map(
      (error) => error.textContent,
    );
    expect(errors).toEqual([
      'Another product or project already has the id x.',
      'x/y is not in an allowed GitHub organisation.',
    ]);
    expect(control(fixture, 'Id').getAttribute('aria-invalid')).toBe('true');
    expect(root(fixture).querySelector('.catalog-form__list')).toBeNull();
  });

  it('says in the alert what no input can show', async () => {
    const fixture = await render('product', {
      problems: [{ field: '', message: 'Something about the entry as a whole.' }],
    });

    expect(root(fixture).querySelector('.catalog-form__list')?.textContent).toContain(
      'Something about the entry as a whole.',
    );
  });

  it('says a failure that is not about an input', async () => {
    const fixture = await render('product', { error: 'your account may not change the products' });

    expect(root(fixture).querySelector('ui-banner')?.textContent).toContain(
      'your account may not change the products',
    );
  });

  it('sends what was typed when Save is pressed', async () => {
    const fixture = await render('product');
    const sent: EntryForm[] = [];
    fixture.componentInstance.submitted.subscribe((form) => sent.push(form));

    type(fixture, 'Name', 'Tool');
    type(fixture, 'Id', 'tool');
    type(fixture, 'Jira project key', 'IMG');
    type(fixture, 'GitHub repository', 'Health-RI/tool');
    type(fixture, 'Files to read', 'README.md\ndocs/guide.md');
    root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      name: 'Tool',
      id: 'tool',
      kind: 'product',
      boards: [{ projectKey: 'IMG' }],
      repositories: [{ repo: 'Health-RI/tool', paths: 'README.md\ndocs/guide.md', read: true }],
    });
  });

  describe('boards', () => {
    it('starts with one board that cannot be removed, since an entry needs one', async () => {
      const fixture = await render('product');

      expect(root(fixture).querySelectorAll('pob-catalog-board')).toHaveLength(1);
      expect(root(fixture).textContent).not.toContain('Remove board');
    });

    it('adds a board of its own, numbered, and sends every board in the order typed', async () => {
      const fixture = await render('product');
      const sent: EntryForm[] = [];
      fixture.componentInstance.submitted.subscribe((form) => sent.push(form));

      type(fixture, 'Jira project key', 'IMG');
      button(fixture, /Add a board/).click();
      fixture.detectChanges();
      type(fixture, 'Jira project key 2', 'IMPL');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));

      expect(root(fixture).querySelectorAll('pob-catalog-board')).toHaveLength(2);
      expect(sent[0].boards.map((board) => board.projectKey)).toEqual(['IMG', 'IMPL']);
    });

    it('removes the board asked for and keeps the others', async () => {
      const fixture = await render('product');
      button(fixture, /Add a board/).click();
      fixture.detectChanges();
      type(fixture, 'Jira project key 1', 'IMG');
      type(fixture, 'Jira project key 2', 'IMPL');

      button(fixture, /Remove board 1/).click();
      fixture.detectChanges();

      const keys = Array.from(
        root(fixture).querySelectorAll<HTMLInputElement>('pob-catalog-board input[type=text]'),
      ).map((input) => input.value);
      expect(keys[0]).toBe('IMPL');
      expect(root(fixture).querySelectorAll('pob-catalog-board')).toHaveLength(1);
    });

    const twoBoards = (): EntryForm => ({
      ...editing.blank('product'),
      boards: [{ projectKey: 'IMG' }, { projectKey: 'IMPLL' }],
    });
    const wrongKey: FieldProblem = {
      field: 'jira_projects[1].project_key',
      message: 'The key is wrong.',
    };

    it('marks the key of the second board when the server names it', async () => {
      const fixture = await render('product', { problems: [wrongKey], initial: twoBoards() });

      const boards = root(fixture).querySelectorAll('pob-catalog-board');
      expect(boards[0].querySelector('.field-error')).toBeNull();
      expect(boards[1].querySelector('.field-error')?.textContent).toBe('The key is wrong.');
    });

    it('stops marking a key once the person edits it, since the message was about the old one', async () => {
      const fixture = await render('product', { problems: [wrongKey], initial: twoBoards() });

      type(fixture, 'Jira project key 2', 'IMPL');
      fixture.detectChanges();

      expect(root(fixture).querySelector('.field-error')).toBeNull();
      expect(root(fixture).querySelector('ui-banner')).toBeNull();
    });

    it('does not move the message onto another board when one is removed', async () => {
      const fixture = await render('product', { problems: [wrongKey], initial: twoBoards() });

      button(fixture, /Remove board 1/).click();
      fixture.detectChanges();

      expect(root(fixture).querySelector('.field-error')).toBeNull();
    });
  });

  describe('text length', () => {
    const TOO_LONG = 'x'.repeat(770);

    it('says in the hints of the name, summary and description what the limit is', async () => {
      const fixture = await render('product');

      for (const label of ['Name', 'Summary', 'Description']) {
        const input = control(fixture, label);
        expect(input.closest('ui-form-field')?.textContent).toContain('Up to 500 characters');
      }
    });

    it('keeps a paste that is too long whole instead of cutting it, and says how many are too many', async () => {
      const fixture = await render('product');

      type(fixture, 'Description', TOO_LONG);
      fixture.detectChanges();

      expect(control(fixture, 'Description').value).toHaveLength(770);
      const field = control(fixture, 'Description').closest('ui-form-field');
      expect(field?.textContent).toContain('770 characters, 270 more than the 500 allowed');
      expect(root(fixture).textContent).toContain('770 / 500 characters, 270 too many');
    });

    it('does not send a text that is too long, and holds Save until it is shortened', async () => {
      const fixture = await render('product');
      const sent: EntryForm[] = [];
      fixture.componentInstance.submitted.subscribe((form) => sent.push(form));

      type(fixture, 'Summary', TOO_LONG);
      fixture.detectChanges();
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));

      expect(sent).toHaveLength(0);
      expect(button(fixture, /^Save$/).disabled).toBe(true);
      expect(root(fixture).textContent).toContain('Shorten it to save');

      type(fixture, 'Summary', 'x'.repeat(500));
      fixture.detectChanges();
      expect(button(fixture, /^Save$/).disabled).toBe(false);
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      expect(sent).toHaveLength(1);
    });

    it('marks a repository description of a project that is too long beside its input', async () => {
      const fixture = await render('project');

      type(fixture, 'Repository description 1', TOO_LONG);
      fixture.detectChanges();

      const field = control(fixture, 'Repository description 1').closest('ui-form-field');
      expect(field?.textContent).toContain('770 characters, 270 more than the 500 allowed');
    });
  });

  describe('the kind', () => {
    it('can be chosen while an entry is added', async () => {
      const fixture = await render('product');

      expect(root(fixture).querySelector<HTMLSelectElement>('select')?.disabled).toBe(false);
    });

    it('is fixed once the entry exists, and says why', async () => {
      const fixture = await render('project');
      fixture.componentRef.setInput('kindLocked', true);
      await fixture.whenStable();

      expect(root(fixture).querySelector<HTMLSelectElement>('select')?.disabled).toBe(true);
      expect(root(fixture).textContent).toContain('cannot be changed');
    });

    it('lets a second repository be removed after the kind was switched to a repository, so the person is never stuck', async () => {
      const fixture = await render('project');
      button(fixture, /Add a repository to this project/).click();
      fixture.detectChanges();
      const select = root(fixture).querySelector<HTMLSelectElement>('select');
      if (!select) {
        throw new Error('no kind select');
      }
      select.value = 'product';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      expect(root(fixture).querySelectorAll('pob-catalog-repository')).toHaveLength(2);
      button(fixture, /Remove repository/).click();
      fixture.detectChanges();

      expect(root(fixture).querySelectorAll('pob-catalog-repository')).toHaveLength(1);
      expect(root(fixture).textContent).not.toContain('Remove repository');
    });
  });

  describe('character counts', () => {
    it('counts the characters typed against the limit under the name, summary and description', async () => {
      const fixture = await render('product');
      type(fixture, 'Name', 'Tool');
      type(fixture, 'Summary', 'A tool.');
      fixture.detectChanges();

      const counts = Array.from(root(fixture).querySelectorAll('.catalog-form__count')).map(
        (count) => count.textContent.trim(),
      );
      expect(counts).toEqual(['4 / 500 characters', '7 / 500 characters', '0 / 500 characters']);
    });

    it('counts an emoji as one character, as the server does', async () => {
      const fixture = await render('product');
      type(fixture, 'Name', '🧪🧪');
      fixture.detectChanges();

      expect(root(fixture).querySelector('.catalog-form__count')?.textContent.trim()).toBe(
        '2 / 500 characters',
      );
    });
  });

  describe('unsaved changes', () => {
    it('is not dirty until something is typed, and dirty after', async () => {
      const fixture = await render('product');
      expect(fixture.componentInstance.dirty()).toBe(false);

      type(fixture, 'Name', 'Tool');

      expect(fixture.componentInstance.dirty()).toBe(true);
    });
  });

  it('says it was cancelled without sending anything', async () => {
    const fixture = await render('product');
    const submitted = jest.fn();
    const cancelled = jest.fn();
    fixture.componentInstance.submitted.subscribe(submitted);
    fixture.componentInstance.cancelled.subscribe(cancelled);

    button(fixture, /Cancel/).click();

    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(submitted).not.toHaveBeenCalled();
  });

  it('cannot be saved twice while a save is running', async () => {
    const fixture = TestBed.createComponent(CatalogForm);
    fixture.componentRef.setInput('initial', editing.blank('product'));
    fixture.componentRef.setInput('saving', true);
    await fixture.whenStable();

    expect(button(fixture, /^Save$/).disabled).toBe(true);
  });

  describe('repositories', () => {
    it('gives a product one repository with no id, name or description of its own', async () => {
      const fixture = await render('product');

      expect(root(fixture).querySelectorAll('pob-catalog-repository')).toHaveLength(1);
      expect(() => control(fixture, 'Repository id')).toThrow();
      expect(root(fixture).textContent).not.toContain('Add a repository to this project');
    });

    it('lets a project add repositories and remove them, each with an id, name and description', async () => {
      const fixture = await render('project');

      button(fixture, /Add a repository to this project/).click();
      await fixture.whenStable();

      expect(root(fixture).querySelectorAll('pob-catalog-repository')).toHaveLength(2);
      expect(control(fixture, 'Repository id 2')).toBeTruthy();
      expect(control(fixture, 'Repository name 2')).toBeTruthy();
      expect(control(fixture, 'Repository description 2')).toBeTruthy();

      button(fixture, /Remove repository 1/).click();
      await fixture.whenStable();

      expect(root(fixture).querySelectorAll('pob-catalog-repository')).toHaveLength(1);
    });

    it('keeps what was typed for each repository apart', async () => {
      const fixture = await render('project');
      button(fixture, /Add a repository to this project/).click();
      await fixture.whenStable();
      const sent: EntryForm[] = [];
      fixture.componentInstance.submitted.subscribe((form) => sent.push(form));

      type(fixture, 'GitHub repository 1', 'Health-RI/one');
      type(fixture, 'GitHub repository 2', 'Health-RI/two');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));

      expect(sent[0].repositories.map((repository) => repository.repo)).toEqual([
        'Health-RI/one',
        'Health-RI/two',
      ]);
    });

    it('turns reading a repository off and the source outline on', async () => {
      const fixture = await render('product');
      const sent: EntryForm[] = [];
      fixture.componentInstance.submitted.subscribe((form) => sent.push(form));
      const checkboxes = Array.from(
        root(fixture).querySelectorAll<HTMLInputElement>('input[type=checkbox]'),
      );

      for (const checkbox of checkboxes) {
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change'));
      }
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));

      expect(sent[0].repositories[0]).toMatchObject({ read: false, sourceDigest: true });
    });
  });
});
