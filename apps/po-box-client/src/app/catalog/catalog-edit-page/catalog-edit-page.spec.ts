import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { CatalogEntry, ProductChange, StoredCatalogEntry } from '../../core/catalog.model';
import { ConfigService } from '../../core/config.service';
import { CatalogEditPage } from './catalog-edit-page';

const tool: CatalogEntry = {
  id: 'tool',
  name: 'Tool',
  summary: 'A tool.',
  description: 'It does things.',
  kind: 'product',
  jira_projects: [{ project_key: 'IMG' }],
  repositories: [
    {
      id: null,
      name: null,
      description: null,
      repo: 'Health-RI/tool',
      paths: ['README.md'],
      source_digest: false,
      read: true,
    },
  ],
};

/** What the server sends for it: the entry with the revision it has now. */
const storedTool: StoredCatalogEntry = { ...tool, revision: 'rev-3' };

/**
 * Lets what a click or a response started run to its end (the save is async), then draws the page.
 * Not `whenStable`: that waits for an HTTP request the test has not yet answered.
 */
async function settle(fixture: ComponentFixture<CatalogEditPage>): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
}

describe('CatalogEditPage', () => {
  let http: HttpTestingController;
  let router: Router;
  let catalog: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    catalog = `${TestBed.inject(ConfigService).apiBaseUrl}/api/catalog`;
  });

  afterEach(() => {
    http.verify();
  });

  const root = (fixture: ComponentFixture<CatalogEditPage>) => fixture.nativeElement as HTMLElement;

  async function open(inputs: {
    id?: string;
    kind?: string;
  }): Promise<ComponentFixture<CatalogEditPage>> {
    const fixture = TestBed.createComponent(CatalogEditPage);
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();
    return fixture;
  }

  function fill(fixture: ComponentFixture<CatalogEditPage>, label: string, value: string): void {
    const found = Array.from(root(fixture).querySelectorAll('label')).find(
      (candidate) => candidate.textContent.replace('*', '').trim() === label,
    );
    const input = root(fixture).querySelector<HTMLInputElement>(
      `[id="${found?.getAttribute('for') ?? ''}"]`,
    );
    if (!input) {
      throw new Error(`no input labelled ${label}`);
    }
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  function press(fixture: ComponentFixture<CatalogEditPage>, name: RegExp): void {
    Array.from(root(fixture).querySelectorAll('button'))
      .find((candidate) => name.test(candidate.textContent))
      ?.click();
  }

  describe('adding', () => {
    it('opens a blank form for a project, and asks the server for nothing', async () => {
      const fixture = await open({ kind: 'project' });

      expect(root(fixture).querySelector('h1')?.textContent).toBe('Add a project');
      expect(root(fixture).textContent).toContain('Add a repository to this project');
      http.expectNone(catalog);
    });

    it('opens a blank form for a repository when no kind is given', async () => {
      const fixture = await open({});

      expect(root(fixture).querySelector('h1')?.textContent).toBe('Add a repository');
    });

    it('opens a blank form for a repository when the kind is not one that exists', async () => {
      const fixture = await open({ kind: 'garbage' });

      expect(root(fixture).querySelector('h1')?.textContent).toBe('Add a repository');
    });

    it('lets the person choose the kind while adding', async () => {
      const fixture = await open({ kind: 'project' });

      expect(root(fixture).querySelector<HTMLSelectElement>('select')?.disabled).toBe(false);
    });

    it('posts what was typed, then goes back to the overview', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Tool');
      fill(fixture, 'Id', 'tool');
      fill(fixture, 'Jira project key', 'IMG');

      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      const request = http.expectOne(catalog);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toMatchObject({
        id: 'tool',
        name: 'Tool',
        kind: 'product',
        jira_projects: [{ project_key: 'IMG' }],
      });
      request.flush(tool);
      await settle(fixture);

      expect(router.navigateByUrl).toHaveBeenCalledWith('/catalog');
    });

    it('stays on the form and marks the input when the server refuses, then lets the person fix it', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Id', 'tool');

      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http.expectOne(catalog).flush(
        {
          error: 'Some of what you filled in needs another look.',
          problems: [
            { field: 'id', message: 'Another product or project already has the id tool.' },
          ],
        },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
      await settle(fixture);

      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(root(fixture).querySelector('.field-error')?.textContent).toBe(
        'Another product or project already has the id tool.',
      );
      expect(root(fixture).textContent).toContain('Not saved');

      fill(fixture, 'Id', 'other');
      expect(root(fixture).querySelector<HTMLInputElement>('input[aria-invalid=true]')?.value).toBe(
        'other',
      );
    });

    it('marks the key of the board the server refused and says to ask the Implementation Team', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Jira project key', 'img');

      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http.expectOne(catalog).flush(
        {
          error: 'Some of what you filled in needs another look.',
          problems: [
            {
              field: 'jira_projects[0].project_key',
              message: 'The Jira project key is the short upper-case code.',
            },
          ],
        },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
      await settle(fixture);

      expect(root(fixture).querySelector('.field-error')?.textContent).toBe(
        'The Jira project key is the short upper-case code.',
      );
      expect(root(fixture).textContent).toContain(
        "Don't know a value, such as the Jira project key of a board? Ask the Implementation Team.",
      );
    });

    it('says a failure that is not about an input, such as being refused', async () => {
      const fixture = await open({ kind: 'product' });

      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http
        .expectOne(catalog)
        .flush(
          { error: 'your account may not change the products and projects' },
          { status: 403, statusText: 'Forbidden' },
        );
      await settle(fixture);

      expect(root(fixture).textContent).toContain(
        'your account may not change the products and projects',
      );
      expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('goes back to the list when cancelled, saving nothing', async () => {
      const fixture = await open({ kind: 'product' });

      press(fixture, /Cancel/);
      await settle(fixture);

      expect(router.navigateByUrl).toHaveBeenCalledWith('/catalog');
      http.expectNone(catalog);
    });
  });

  describe('changing', () => {
    async function openTool(): Promise<ComponentFixture<CatalogEditPage>> {
      const fixture = await open({ id: 'tool' });
      http.expectOne(catalog).flush([storedTool]);
      await settle(fixture);
      return fixture;
    }

    it('fills the form with what the entry has now', async () => {
      const fixture = await openTool();

      expect(root(fixture).querySelector('h1')?.textContent).toBe('Edit Tool');
      const values = Array.from(
        root(fixture).querySelectorAll<HTMLInputElement>('input[type=text]'),
      ).map((input) => input.value);
      expect(values).toEqual(expect.arrayContaining(['Tool', 'tool', 'IMG', 'Health-RI/tool']));
    });

    it('puts the change under the id the entry has now, so an edited id renames it', async () => {
      const fixture = await openTool();
      fill(fixture, 'Id', 'tool-two');

      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      const request = http.expectOne(`${catalog}/tool`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toMatchObject({ id: 'tool-two' });
      expect(request.request.body).not.toHaveProperty('revision');
      // The revision read with the entry says which version this change starts from.
      expect(request.request.headers.get('If-Match')).toBe('rev-3');
      request.flush({ ...storedTool, id: 'tool-two' });
      await settle(fixture);

      expect(router.navigateByUrl).toHaveBeenCalledWith('/catalog');
    });

    /** Types a new name, saves, and has the server refuse: someone else saved the entry first. */
    async function conflictAfterRenaming(
      fixture: ComponentFixture<CatalogEditPage>,
      theirs: StoredCatalogEntry | null,
      changes: ProductChange[] = [],
    ): Promise<void> {
      fill(fixture, 'Name', 'Tool, renamed');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http
        .expectOne(`${catalog}/tool`)
        .flush(
          { error: 'someone else changed this since you opened it, so nothing was changed.' },
          { status: 412, statusText: 'Precondition Failed' },
        );
      await settle(fixture);
      // To say who, and to offer their version, the page reads the entry and the changes again.
      http.expectOne(catalog).flush(theirs === null ? [] : [theirs]);
      http
        .expectOne(`${catalog}/changes?page=1&page_size=20`)
        .flush({ items: changes, total: changes.length, page: 1, page_size: 20 });
      await settle(fixture);
    }

    const theirChange: ProductChange = {
      at: 1_800_000_000,
      editor: 'acc-2',
      editor_name: 'Ann',
      action: 'changed',
      product_id: 'tool',
      product_name: 'Tool',
      fields: ['summary'],
    };
    const theirs: StoredCatalogEntry = {
      ...storedTool,
      summary: 'Ann wrote this.',
      revision: 'rev-4',
    };

    it('says who saved the entry first, and keeps what the person typed, when the server refuses with 412', async () => {
      const fixture = await openTool();

      await conflictAfterRenaming(fixture, theirs, [theirChange]);

      expect(root(fixture).textContent).toContain('Ann saved this entry');
      expect(root(fixture).textContent).toContain('Save over their change');
      expect(root(fixture).textContent).toContain('Load their version');
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(
        Array.from(root(fixture).querySelectorAll<HTMLInputElement>('input[type=text]')).map(
          (input) => input.value,
        ),
      ).toContain('Tool, renamed');
    });

    it('still offers the choice when the record does not say who changed it', async () => {
      const fixture = await openTool();

      await conflictAfterRenaming(fixture, theirs);

      expect(root(fixture).textContent).toContain('Someone else saved this entry');
      expect(root(fixture).textContent).toContain('Save over their change');
    });

    it('saves what was typed over their change, starting from the version it found', async () => {
      const fixture = await openTool();
      await conflictAfterRenaming(fixture, theirs, [theirChange]);

      press(fixture, /Save over their change/);
      await settle(fixture);

      const request = http.expectOne(`${catalog}/tool`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.headers.get('If-Match')).toBe('rev-4');
      expect(request.request.body).toMatchObject({ name: 'Tool, renamed', summary: 'A tool.' });
      request.flush({ ...storedTool, name: 'Tool, renamed', revision: 'rev-5' });
      await settle(fixture);

      expect(router.navigateByUrl).toHaveBeenCalledWith('/catalog');
    });

    it('asks again when a third person saved in between, and never overwrites without the latest version', async () => {
      const fixture = await openTool();
      await conflictAfterRenaming(fixture, theirs, [theirChange]);

      press(fixture, /Save over their change/);
      await settle(fixture);
      http
        .expectOne(`${catalog}/tool`)
        .flush({ error: 'changed again' }, { status: 412, statusText: 'Precondition Failed' });
      await settle(fixture);
      http.expectOne(catalog).flush([{ ...theirs, revision: 'rev-6' }]);
      http
        .expectOne(`${catalog}/changes?page=1&page_size=20`)
        .flush({ items: [theirChange], total: 1, page: 1, page_size: 20 });
      await settle(fixture);

      expect(root(fixture).textContent).toContain('Save over their change');
      expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('loads their version, dropping what was typed, when the person chooses it', async () => {
      const fixture = await openTool();
      await conflictAfterRenaming(fixture, theirs, [theirChange]);

      press(fixture, /Load their version/);
      await settle(fixture);

      const values = Array.from(
        root(fixture).querySelectorAll<HTMLInputElement>('input[type=text]'),
      ).map((input) => input.value);
      expect(values).toContain('Tool');
      expect(values).not.toContain('Tool, renamed');
      expect(root(fixture).textContent).not.toContain('Save over their change');
      // Their version is what is being edited now, so a following save starts from it.
      fill(fixture, 'Name', 'Tool again');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      expect(http.expectOne(`${catalog}/tool`).request.headers.get('If-Match')).toBe('rev-4');
    });

    it('says the entry is gone when it was removed while the person edited it', async () => {
      const fixture = await openTool();

      await conflictAfterRenaming(fixture, null);

      expect(root(fixture).textContent).toContain('was removed');
      expect(root(fixture).textContent).not.toContain('Save over their change');
    });

    it('cannot change the kind of an entry that exists', async () => {
      const fixture = await openTool();

      const kind = root(fixture).querySelector<HTMLSelectElement>('select');
      expect(kind?.disabled).toBe(true);
      expect(root(fixture).textContent).toContain('cannot be changed');
    });

    it('says there is no such entry for an id that does not exist', async () => {
      const fixture = await open({ id: 'nope' });
      http.expectOne(catalog).flush([storedTool]);
      await settle(fixture);

      expect(root(fixture).textContent).toContain('There is no project or repository called nope.');
    });

    it('says when the entries cannot be loaded', async () => {
      const fixture = await open({ id: 'tool' });
      http.expectOne(catalog).flush({ error: 'no' }, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);

      expect(root(fixture).textContent).toContain('Unable to load the projects and repositories.');
    });
  });

  describe('leaving with something typed that is not saved', () => {
    const leaveDialog = (fixture: ComponentFixture<CatalogEditPage>) =>
      root(fixture).querySelector<HTMLDialogElement>('pob-catalog-leave-dialog dialog');

    it('lets a form nobody typed in go without asking', async () => {
      const fixture = await open({ kind: 'product' });

      expect(fixture.componentInstance.canLeave()).toBe(true);
    });

    it('asks in the page once something is typed, and stays when the person keeps editing', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Half done');

      const answer = fixture.componentInstance.canLeave();
      await settle(fixture);
      expect(leaveDialog(fixture)?.open).toBe(true);
      press(fixture, /Keep editing/);

      expect(await answer).toBe(false);
      await settle(fixture);
      expect(leaveDialog(fixture)?.open).toBe(false);
    });

    it('lets the person go, losing what was typed, when they say so', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Half done');

      const answer = fixture.componentInstance.canLeave();
      await settle(fixture);
      press(fixture, /Leave without saving/);

      expect(await answer).toBe(true);
    });

    it('gives a second navigation the question already open, so neither is left waiting', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Half done');

      const first = fixture.componentInstance.canLeave();
      const second = fixture.componentInstance.canLeave();
      await settle(fixture);
      press(fixture, /Leave without saving/);

      expect(second).toBe(first);
      expect(await first).toBe(true);
    });

    it('asks again after a question was answered', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Half done');
      const first = fixture.componentInstance.canLeave();
      await settle(fixture);
      press(fixture, /Keep editing/);
      await first;

      const again = fixture.componentInstance.canLeave();
      await settle(fixture);

      expect(leaveDialog(fixture)?.open).toBe(true);
      press(fixture, /Keep editing/);
      expect(await again).toBe(false);
    });

    it('does not ask again once what was typed is typed back to what it was', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Half done');
      fill(fixture, 'Name', '');

      expect(fixture.componentInstance.canLeave()).toBe(true);
    });

    it('does not ask after the entry is saved, which is itself a way of leaving', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Tool');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http.expectOne(catalog).flush(tool);
      await settle(fixture);

      expect(fixture.componentInstance.canLeave()).toBe(true);
    });

    it('asks again when the move to the overview did not happen after a save', async () => {
      jest.spyOn(router, 'navigateByUrl').mockResolvedValue(false);
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Tool');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http.expectOne(catalog).flush(tool);
      await settle(fixture);
      fill(fixture, 'Name', 'Tool, and more typed after');

      expect(fixture.componentInstance.canLeave()).toBeInstanceOf(Promise);
    });

    it('still asks after a save the server refused, because nothing was saved', async () => {
      const fixture = await open({ kind: 'product' });
      fill(fixture, 'Name', 'Tool');
      root(fixture).querySelector('form')?.dispatchEvent(new Event('submit'));
      await settle(fixture);
      http.expectOne(catalog).flush({ error: 'no' }, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);

      expect(fixture.componentInstance.canLeave()).toBeInstanceOf(Promise);
    });

    it('has the browser ask before the tab is closed, only while something is not saved', async () => {
      const fixture = await open({ kind: 'product' });
      const closing = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(closing()).toBe(false);

      fill(fixture, 'Name', 'Half done');

      expect(closing()).toBe(true);
    });
  });
});
