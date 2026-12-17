import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CatalogEditing } from './catalog-editing.service';
import {
  boardField,
  repositoryField,
  type CatalogEntry,
  type EntryForm,
  type FieldProblem,
  type ProductChange,
  type StoredCatalogEntry,
} from './catalog.model';
import { ConfigService } from './config.service';

const project: CatalogEntry = {
  id: 'catalogue',
  name: 'Catalogue',
  summary: 'The catalogue.',
  description: 'A CKAN catalogue.',
  kind: 'project',
  jira_projects: [
    {
      project_key: 'CAT',
    },
    {
      project_key: 'IMPL',
    },
  ],
  repositories: [
    {
      id: 'web',
      name: 'Web',
      description: 'The web app.',
      repo: 'Health-RI/web',
      paths: ['README.md', 'docs/guide.md'],
      source_digest: true,
      read: true,
    },
  ],
};

const product: CatalogEntry = {
  ...project,
  id: 'tool',
  name: 'Tool',
  kind: 'product',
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

const storedProduct: StoredCatalogEntry = { ...product, revision: 'rev-7' };

describe('CatalogEditing', () => {
  let editing: CatalogEditing;
  let http: HttpTestingController;
  let catalog: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    editing = TestBed.inject(CatalogEditing);
    http = TestBed.inject(HttpTestingController);
    catalog = `${TestBed.inject(ConfigService).apiBaseUrl}/api/catalog`;
  });

  afterEach(() => {
    http.verify();
  });

  function entryOf(form: EntryForm): CatalogEntry {
    return editing.entryOf(form);
  }

  describe('turning an entry into a form and back', () => {
    it('gives back the entry it was given, for a project and for a product', () => {
      expect(entryOf(editing.formOf(project))).toEqual(project);
      expect(entryOf(editing.formOf(product))).toEqual(product);
    });

    it('shows one board for each Jira project and the paths one to a line', () => {
      const form = editing.formOf(project);

      expect(form.boards.map((board) => board.projectKey)).toEqual(['CAT', 'IMPL']);
      expect(form.repositories[0].paths).toBe('README.md\ndocs/guide.md');
    });

    it('sends no id, name or description for the one repository of a product, whatever is typed', () => {
      const form = editing.formOf(product);
      form.repositories[0].name = 'typed before switching kind';

      const repository = entryOf(form).repositories[0];

      expect(repository.id).toBeNull();
      expect(repository.name).toBeNull();
      expect(repository.description).toBeNull();
    });

    it('drops blank lines from the paths and the spaces around each', () => {
      const form = editing.formOf(product);
      form.repositories[0].paths = ' README.md \n\n docs/a.md\n';

      expect(entryOf(form).repositories[0].paths).toEqual(['README.md', 'docs/a.md']);
    });
  });

  describe('boards', () => {
    it('keeps the boards in the order typed', () => {
      const form = editing.formOf(product);
      form.boards = [...form.boards, editing.blankBoard()];
      form.boards[2].projectKey = 'IMG';

      const sent = entryOf(form).jira_projects;

      expect(sent.map((board) => board.project_key)).toEqual(['CAT', 'IMPL', 'IMG']);
    });

    it('leaves a key that is not a Jira project key to the server, which holds every rule', () => {
      const form = editing.formOf(product);
      form.boards[0].projectKey = 'not a key';

      expect(entryOf(form).jira_projects[0].project_key).toBe('not a key');
    });
  });

  describe('a blank form', () => {
    it('has one repository to fill in, read by default, and nothing typed', () => {
      const form = editing.blank('project');

      expect(form.kind).toBe('project');
      expect(form.id).toBe('');
      expect(form.boards).toEqual([editing.blankBoard()]);
      expect(form.repositories).toEqual([editing.blankRepository()]);
      expect(form.repositories[0].read).toBe(true);
    });
  });

  describe('saving', () => {
    it('posts a new entry when there is no current id', async () => {
      const saving = editing.save(null, editing.formOf(product));

      const request = http.expectOne(catalog);
      expect(request.request.method).toBe('POST');
      request.flush(product);

      expect(await saving).toEqual({ saved: product });
    });

    it('puts to the current id, from the version that was read, when changing an entry', async () => {
      const saving = editing.save({ id: 'old-id', revision: 'rev-7' }, editing.formOf(product));

      const request = http.expectOne(`${catalog}/old-id`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.headers.get('If-Match')).toBe('rev-7');
      request.flush(storedProduct);

      expect(await saving).toEqual({ saved: storedProduct });
    });

    const refuseAsChanged = (): void => {
      http
        .expectOne(`${catalog}/tool`)
        .flush(
          { error: 'someone else changed this since you opened it, so nothing was changed.' },
          { status: 412, statusText: 'Precondition Failed' },
        );
    };
    const theirChange: ProductChange = {
      at: 1_800_000_000,
      editor: 'acc-2',
      editor_name: 'Ann',
      action: 'changed',
      product_id: 'tool',
      product_name: 'Tool',
      fields: ['summary'],
    };
    const olderChange: ProductChange = { ...theirChange, product_id: 'other', editor: 'acc-3' };

    it('hands back their version and who saved it when the entry is no longer the one started from', async () => {
      const saving = editing.save({ id: 'tool', revision: 'old' }, editing.formOf(product));
      refuseAsChanged();
      await Promise.resolve();
      http.expectOne(catalog).flush([storedProduct]);
      http
        .expectOne(`${catalog}/changes?page=1&page_size=20`)
        .flush({ items: [olderChange, theirChange], total: 2, page: 1, page_size: 20 });

      expect(await saving).toEqual({ conflict: { latest: storedProduct, change: theirChange } });
    });

    it('hands back their version without a change when the record does not hold one for it', async () => {
      const saving = editing.save({ id: 'tool', revision: 'old' }, editing.formOf(product));
      refuseAsChanged();
      await Promise.resolve();
      http.expectOne(catalog).flush([storedProduct]);
      http
        .expectOne(`${catalog}/changes?page=1&page_size=20`)
        .flush({ items: [olderChange], total: 1, page: 1, page_size: 20 });

      expect(await saving).toEqual({ conflict: { latest: storedProduct, change: null } });
    });

    it('says the entry was removed when it is gone by the time their version is read', async () => {
      const saving = editing.save({ id: 'tool', revision: 'old' }, editing.formOf(product));
      refuseAsChanged();
      await Promise.resolve();
      http.expectOne(catalog).flush([]);
      http
        .expectOne(`${catalog}/changes?page=1&page_size=20`)
        .flush({ items: [], total: 0, page: 1, page_size: 20 });

      expect(await saving).toEqual({ error: expect.stringContaining('was removed') });
    });

    it('says something went wrong, not a conflict, when their version cannot be read', async () => {
      const saving = editing.save({ id: 'tool', revision: 'old' }, editing.formOf(product));
      refuseAsChanged();
      await Promise.resolve();
      http.expectOne(catalog).flush({ error: 'no' }, { status: 500, statusText: 'Server Error' });
      http
        .expectOne(`${catalog}/changes?page=1&page_size=20`)
        .flush({ error: 'no' }, { status: 500, statusText: 'Server Error' });

      expect(await saving).toEqual({ error: 'no' });
    });

    it('hands back the inputs the server refused, each with its message', async () => {
      const saving = editing.save(null, editing.formOf(product));

      http.expectOne(catalog).flush(
        {
          error: 'Some of what you filled in needs another look.',
          problems: [
            { field: 'id', message: 'Another product or project already has the id tool.' },
            { field: 'jira_projects', message: 'Add at least one board.' },
          ],
        },
        { status: 422, statusText: 'Unprocessable Entity' },
      );

      expect(await saving).toEqual({
        problems: [
          { field: 'id', message: 'Another product or project already has the id tool.' },
          { field: 'jira_projects', message: 'Add at least one board.' },
        ],
      });
    });

    it("says the server's own sentence for a failure that is not about an input", async () => {
      const saving = editing.save(null, editing.formOf(product));

      http
        .expectOne(catalog)
        .flush(
          { error: 'your account may not change the products and projects' },
          { status: 403, statusText: 'Forbidden' },
        );

      expect(await saving).toEqual({
        error: 'your account may not change the products and projects',
      });
    });

    it('says something went wrong when the server could not be reached', async () => {
      const saving = editing.save(null, editing.formOf(product));

      http.expectOne(catalog).error(new ProgressEvent('error'));

      expect(await saving).toEqual({ error: expect.stringContaining('Something went wrong') });
    });
  });

  describe('removing', () => {
    it('is done when the server says so', async () => {
      const removing = editing.remove(storedProduct);

      http.expectOne(`${catalog}/tool`).flush(null);

      expect(await removing).toBeNull();
    });

    it('says why when the server refuses, for instance for the last one left', async () => {
      const removing = editing.remove(storedProduct);

      http
        .expectOne(`${catalog}/tool`)
        .flush(
          { error: 'The last product or project cannot be removed.' },
          { status: 422, statusText: 'Unprocessable Entity' },
        );

      expect(await removing).toBe('The last product or project cannot be removed.');
    });
  });

  describe('text longer than the server accepts', () => {
    const over = (length: number): string => 'x'.repeat(length);

    it('finds nothing wrong with a text at the limit', () => {
      const form = { ...editing.formOf(project), name: over(500), summary: over(500) };

      expect(editing.lengthProblems(form)).toEqual([]);
    });

    it('names each text that is over, with how many characters too many', () => {
      const form = { ...editing.formOf(project), summary: over(501), description: over(770) };

      expect(editing.lengthProblems(form)).toEqual([
        {
          field: 'summary',
          message: 'Too long: 501 characters, 1 more than the 500 allowed. Shorten it.',
        },
        {
          field: 'description',
          message: 'Too long: 770 characters, 270 more than the 500 allowed. Shorten it.',
        },
      ]);
    });

    it('checks the name and description of each repository of a project, by their index', () => {
      const base = editing.formOf(project);
      const form = {
        ...base,
        repositories: [{ ...base.repositories[0], name: over(501) }],
      };

      expect(editing.lengthProblems(form).map((problem) => problem.field)).toEqual([
        repositoryField(0, 'name'),
      ]);
    });

    it('ignores the repository texts of a product, which are never sent', () => {
      const base = editing.formOf(product);
      const form = {
        ...base,
        repositories: [{ ...base.repositories[0], name: over(900) }],
      };

      expect(editing.lengthProblems(form)).toEqual([]);
    });

    it('does not count the spaces and line breaks around a text, as the server trims it first', () => {
      expect(editing.characters(`  ${over(500)}\n`)).toBe(500);
      const form = editing.blank('product');
      form.description = `${over(500)}\n`;

      expect(editing.lengthProblems(form)).toEqual([]);
    });

    it('counts characters as the server does, so an emoji is one', () => {
      expect(editing.characters('🧪🧪')).toBe(2);
      expect(editing.countLabel('🧪🧪')).toBe('2 / 500 characters');
    });

    it('says how many are too many in the count once over the limit', () => {
      expect(editing.countLabel(over(500))).toBe('500 / 500 characters');
      expect(editing.countLabel(over(770))).toBe('770 / 500 characters, 270 too many');
    });
  });

  describe('knowing whether leaving would lose something', () => {
    it('is clean until something is typed, and clean again when it is typed back', () => {
      const initial = editing.formOf(project);
      const typed = editing.formOf(project);

      expect(editing.isDirty(initial, typed)).toBe(false);
      typed.name = 'Catalogue, renamed';
      expect(editing.isDirty(initial, typed)).toBe(true);
      typed.name = 'Catalogue';
      expect(editing.isDirty(initial, typed)).toBe(false);
    });

    it('sees a change deep in a board or a repository', () => {
      const initial = editing.formOf(project);
      const inBoard = editing.formOf(project);
      inBoard.boards[1].projectKey = 'FDP';
      const inRepository = editing.formOf(project);
      inRepository.repositories[0].sourceDigest = false;

      expect(editing.isDirty(initial, inBoard)).toBe(true);
      expect(editing.isDirty(initial, inRepository)).toBe(true);
    });

    it('sees a board added to a blank form', () => {
      const blank = editing.blank('product');
      const added = editing.blank('product');
      added.boards.push(editing.blankBoard());

      expect(editing.isDirty(blank, added)).toBe(true);
    });
  });

  describe('describing a recorded change', () => {
    const change = (extra: Partial<ProductChange>): ProductChange => ({
      at: 1,
      editor: 'acc-1',
      editor_name: 'Test User',
      action: 'changed',
      product_id: 'tool',
      product_name: 'Tool',
      fields: [],
      ...extra,
    });

    it('says who changed which inputs of what, without the values', () => {
      expect(editing.describeChange(change({ fields: ['name', 'jira_projects'] }))).toBe(
        'Test User changed the name, the boards of Tool',
      );
    });

    it('says who added or removed it', () => {
      expect(editing.describeChange(change({ action: 'added' }))).toBe('Test User added Tool');
      expect(editing.describeChange(change({ action: 'removed' }))).toBe('Test User removed Tool');
    });

    it('falls back to the account id when the name was not known', () => {
      expect(editing.describeChange(change({ action: 'added', editor_name: null }))).toBe(
        'acc-1 added Tool',
      );
    });

    it('says so when a save changed nothing', () => {
      expect(editing.describeChange(change({}))).toBe(
        'Test User saved Tool without changing anything',
      );
    });
  });

  describe('dropping what the server said once it no longer applies', () => {
    const problems: FieldProblem[] = [
      { field: 'name', message: 'a' },
      { field: 'jira_projects', message: 'b' },
      { field: 'jira_projects[0].project_key', message: 'c' },
      { field: 'jira_projects[1].project_key', message: 'd' },
      { field: 'repositories[1].repo', message: 'e' },
    ];
    const fields = (list: FieldProblem[]) => list.map((problem) => problem.field);

    it('drops only the problem of the input that was edited', () => {
      expect(fields(editing.withoutProblemOf(problems, 'name'))).toEqual([
        'jira_projects',
        'jira_projects[0].project_key',
        'jira_projects[1].project_key',
        'repositories[1].repo',
      ]);
    });

    it('drops the problems of a list and its items once an item is added or removed, since places shift', () => {
      expect(fields(editing.withoutProblemsOfList(problems, 'jira_projects'))).toEqual([
        'name',
        'repositories[1].repo',
      ]);
    });

    it('drops the problems of one item and of its list when that item is edited, and keeps the other items', () => {
      expect(fields(editing.withoutProblemsOfItem(problems, 'jira_projects', 1))).toEqual([
        'name',
        'jira_projects[0].project_key',
        'repositories[1].repo',
      ]);
    });

    it('does not mistake item 1 for item 10', () => {
      const many: FieldProblem[] = [{ field: 'repositories[10].repo', message: 'x' }];

      expect(editing.withoutProblemsOfItem(many, 'repositories', 1)).toEqual(many);
    });
  });

  describe('confirming a removal', () => {
    it.each(['Catalogue', 'catalogue', 'CATALOGUE', 'Catalogue ', ' Catalogue\n'])(
      'accepts the name %j, whatever the capitals and the spaces around it',
      (typed) => {
        expect(editing.confirmsRemoval(project, typed)).toBe(true);
      },
    );

    it.each(['', ' ', 'Catalog', 'Catalogue!', 'Cata logue'])('does not accept %j', (typed) => {
      expect(editing.confirmsRemoval(project, typed)).toBe(false);
    });

    it('accepts nothing when there is nothing to remove', () => {
      expect(editing.confirmsRemoval(null, '')).toBe(false);
    });
  });

  describe('finding what belongs beside which input', () => {
    const problems = [
      { field: 'id', message: 'about the id' },
      { field: 'repositories[1].repo', message: 'about the second repository' },
      { field: 'jira_projects[1].project_key', message: 'about the second key' },
      { field: 'jira_projects[7].colour', message: 'about an input no board has' },
      { field: '', message: 'about the whole entry' },
    ];

    it('finds the message for an input by the name the server gave it', () => {
      expect(editing.messageFor(problems, 'id')).toBe('about the id');
      expect(editing.messageFor(problems, repositoryField(1, 'repo'))).toBe(
        'about the second repository',
      );
      expect(editing.messageFor(problems, boardField(1, 'project_key'))).toBe(
        'about the second key',
      );
      expect(editing.messageFor(problems, 'summary')).toBeNull();
    });

    it('knows a problem concerns the Jira inputs', () => {
      expect(editing.involvesJira(problems)).toBe(true);
      expect(editing.involvesJira([problems[0]])).toBe(false);
    });

    it('leaves for the banner only a problem no input shows', () => {
      expect(editing.unplaced(problems)).toEqual([problems[3], problems[4]]);
    });

    it('reads no problems from an error that is not a refusal', () => {
      expect(editing.problemsOf(new Error('x'))).toBeNull();
      expect(
        editing.problemsOf(new HttpErrorResponse({ status: 500, error: { problems: [] } })),
      ).toBeNull();
      expect(
        editing.problemsOf(new HttpErrorResponse({ status: 422, error: { error: 'plain' } })),
      ).toBeNull();
    });

    it('treats a refusal that names no input as another kind of failure, so it is still said', () => {
      expect(
        editing.problemsOf(new HttpErrorResponse({ status: 422, error: { problems: [] } })),
      ).toBeNull();
      expect(
        editing.problemsOf(
          new HttpErrorResponse({ status: 422, error: { problems: [{ field: 3 }, null] } }),
        ),
      ).toBeNull();
    });
  });
});
