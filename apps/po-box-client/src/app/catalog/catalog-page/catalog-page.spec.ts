import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { ChangesPage, ProductChange, StoredCatalogEntry } from '../../core/catalog.model';
import { CatalogService } from '../../core/catalog.service';
import { ConfigService } from '../../core/config.service';
import { CatalogPage } from './catalog-page';

const entry = (id: string, name: string, kind: StoredCatalogEntry['kind']): StoredCatalogEntry => ({
  revision: `rev-${id}`,
  id,
  name,
  summary: `${name} summary.`,
  description: 'd',
  kind,
  jira_projects: [{ project_key: 'CAT' }],
  repositories: [],
});

const change = (extra: Partial<ProductChange>): ProductChange => ({
  at: 1_800_000_000,
  editor: 'acc-1',
  editor_name: 'Test User',
  action: 'changed',
  product_id: 'tool',
  product_name: 'Tool',
  fields: ['name'],
  ...extra,
});

/** What the server answers for the changes: `items` is the page shown, `total` all there are. */
const changesPage = (items: ProductChange[], total = items.length, page = 1): ChangesPage => ({
  items,
  total,
  page,
  page_size: 20,
});

const entries = [entry('catalogue', 'Catalogue', 'project'), entry('tool', 'Tool', 'product')];

/**
 * Lets what a click or a response started run to its end, then draws the page. Not `whenStable`:
 * that waits for an HTTP request the test has not yet answered.
 */
async function settle(fixture: ComponentFixture<CatalogPage>): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
}

describe('CatalogPage', () => {
  let http: HttpTestingController;
  let catalog: string;
  let changesUrl: string;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    catalog = `${TestBed.inject(ConfigService).apiBaseUrl}/api/catalog`;
    changesUrl = `${catalog}/changes?page=1&page_size=20`;
  });

  afterEach(() => {
    http.verify();
  });

  async function render(changes: ProductChange[] = []): Promise<ComponentFixture<CatalogPage>> {
    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();
    http.expectOne(catalog).flush(entries);
    http.expectOne(changesUrl).flush(changesPage(changes));
    await settle(fixture);
    return fixture;
  }

  const text = (fixture: ComponentFixture<CatalogPage>) =>
    (fixture.nativeElement as HTMLElement).textContent;

  function button(fixture: ComponentFixture<CatalogPage>, name: RegExp): HTMLButtonElement {
    const found = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ).find((candidate) => name.test(candidate.textContent.trim()));
    if (!found) {
      throw new Error(`no button ${name.source}`);
    }
    return found;
  }

  it('lists the projects apart from the repositories, each with the board its tickets go to', async () => {
    const fixture = await render();

    const headings = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('h2')).map(
      (heading) => heading.textContent,
    );
    expect(headings).toEqual(['Projects', 'Repositories']);
    expect(text(fixture)).toContain('Catalogue');
    expect(text(fixture)).toContain('CAT board');
    expect(text(fixture)).not.toContain('Jira project');
  });

  it('offers to add a project or a repository, and to edit or remove each one', async () => {
    const fixture = await render();

    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a')).map(
      (link) => [link.textContent.trim(), link.getAttribute('href')],
    );
    expect(links).toEqual(
      expect.arrayContaining([
        ['Add a project', '/catalog/new?kind=project'],
        ['Add a repository', '/catalog/new?kind=product'],
        ['Edit Catalogue', '/catalog/catalogue/edit'],
        ['Edit Tool', '/catalog/tool/edit'],
      ]),
    );
    expect(button(fixture, /Remove Catalogue/)).toBeTruthy();
  });

  /** Types the name in the dialog, as the person has to, and presses Remove. */
  function confirmRemoval(fixture: ComponentFixture<CatalogPage>, name: string): void {
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog') as HTMLElement;
    const input = dialog.querySelector('input') as HTMLInputElement;
    input.value = name;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const remove = Array.from(dialog.querySelectorAll('button')).find(
      (candidate) => candidate.textContent.trim() === `Remove ${name}`,
    );
    remove?.click();
  }

  it('has a Save button, bottom left under the lists, that goes to the home page', async () => {
    const fixture = await render();

    const footer = (fixture.nativeElement as HTMLElement).querySelector('.catalog-page__footer');
    const save = footer?.querySelector('a');
    expect(save?.textContent.trim()).toBe('Save');
    expect(save?.getAttribute('href')).toBe('/');
    // After the lists, so at the bottom, and the only thing in the footer so it sits at the start.
    const lists = (fixture.nativeElement as HTMLElement).querySelector('.catalog-page__groups');
    expect(lists?.compareDocumentPosition(footer as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('asks in the page before removing, and removes nothing when cancelled', async () => {
    const fixture = await render();

    button(fixture, /^\s*Remove Tool\s*$/).click();
    await settle(fixture);

    const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog');
    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent).toContain('Remove Tool?');
    expect(dialog?.textContent).toContain('Tickets already created in Jira are not affected');

    button(fixture, /^Cancel$/).click();
    await settle(fixture);

    expect(dialog?.open).toBe(false);
    http.expectNone(`${catalog}/tool`);
  });

  it('does not remove anything until the name is typed', async () => {
    const fixture = await render();
    button(fixture, /^\s*Remove Tool\s*$/).click();
    await settle(fixture);

    const remove = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('dialog button'),
    ).find((candidate) => candidate.textContent.trim() === 'Remove Tool') as HTMLButtonElement;
    remove.click();
    await settle(fixture);

    expect(remove.disabled).toBe(true);
    http.expectNone(`${catalog}/tool`);
  });

  it('removes what was confirmed, says so, and lists again', async () => {
    const fixture = await render();
    button(fixture, /^\s*Remove Tool\s*$/).click();
    await settle(fixture);

    confirmRemoval(fixture, 'Tool');
    await settle(fixture);
    const request = http.expectOne(`${catalog}/tool`);
    expect(request.request.method).toBe('DELETE');
    // The version of the entry as the page listed it, so a removal of a changed one is refused.
    expect(request.request.headers.get('If-Match')).toBe('rev-tool');
    request.flush(null);
    await settle(fixture);
    http.expectOne(catalog).flush([entries[0]]);
    http.expectOne(changesUrl).flush(changesPage([change({ action: 'removed' })]));
    await settle(fixture);

    expect(text(fixture)).toContain('Removed Tool.');
    expect(text(fixture)).not.toContain('Tool summary.');
  });

  it('does not show the last removal as done next to the failure of the next one', async () => {
    const fixture = await render();
    TestBed.inject(CatalogService).notice.set('Removed Old tool.');
    button(fixture, /^\s*Remove Tool\s*$/).click();
    await settle(fixture);

    confirmRemoval(fixture, 'Tool');
    await settle(fixture);
    http
      .expectOne(`${catalog}/tool`)
      .flush({ error: 'It could not be removed.' }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    http.expectOne(catalog).flush(entries);
    http.expectOne(changesUrl).flush(changesPage([]));
    await settle(fixture);

    expect(text(fixture)).toContain('It could not be removed.');
    expect(text(fixture)).not.toContain('Removed Old tool.');
  });

  it('says when the recent changes cannot be loaded, instead of leaving the list out unexplained', async () => {
    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();
    http.expectOne(catalog).flush(entries);
    http.expectOne(changesUrl).flush({ error: 'no' }, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    expect(text(fixture)).toContain('Unable to load the recent changes.');
    expect(text(fixture)).toContain('Catalogue');
  });

  it('shows who changed what lately, newest first, and nothing of what the inputs held', async () => {
    const fixture = await render([
      change({ action: 'removed', product_name: 'Old tool', fields: [] }),
      change({ fields: ['name', 'jira_projects'] }),
    ]);

    const lines = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.catalog-page__log li'),
    ).map((line) => line.textContent.replace(/\s+/g, ' ').trim());
    expect(text(fixture)).toContain('Recent changes');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Test User removed Old tool');
    expect(lines[1]).toContain('Test User changed the name, the boards of Tool');
  });

  it('gives each change its time as a machine-readable date, so the <time> element is valid', async () => {
    const fixture = await render([change({ at: 1_700_000_000 })]);

    const time = (fixture.nativeElement as HTMLElement).querySelector('.catalog-page__log time');
    expect(time?.getAttribute('datetime')).toBe('2023-11-14T22:13:20.000Z');
  });

  it('asks for the page of changes and the page size that the URL names', async () => {
    await TestBed.inject(Router).navigateByUrl('/?page=2&page_size=50');
    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();
    http.expectOne(catalog).flush(entries);
    http
      .expectOne(`${catalog}/changes?page=2&page_size=50`)
      .flush({ items: [change({})], total: 60, page: 2, page_size: 50 });
    await settle(fixture);

    expect(text(fixture)).toContain('Test User changed the name of Tool');
  });

  it('starts from the first page, at the usual size, for a page or size no one may ask for', async () => {
    await TestBed.inject(Router).navigateByUrl('/?page=-4&page_size=100000');
    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();
    http.expectOne(catalog).flush(entries);
    http.expectOne(changesUrl).flush(changesPage([]));
    await settle(fixture);

    expect(text(fixture)).toContain('Catalogue');
  });

  it('moves to the page of changes the person picks, keeping it in the URL', async () => {
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();
    http.expectOne(catalog).flush(entries);
    http.expectOne(changesUrl).flush(changesPage([change({})], 45));
    await settle(fixture);

    button(fixture, /^\s*Next\s*$/).click();

    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { page: '2', page_size: undefined },
      queryParamsHandling: 'merge',
    });
  });

  it('shows no pager when every change fits on one page', async () => {
    const fixture = await render([change({})]);

    expect(
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).map((b) =>
        b.textContent.trim(),
      ),
    ).not.toContain('Next');
  });

  it('shows no heading for changes when there are none yet', async () => {
    const fixture = await render([]);

    expect(text(fixture)).not.toContain('Recent changes');
  });

  it('says why when the server refuses to remove one, for instance the last', async () => {
    const fixture = await render();
    button(fixture, /^\s*Remove Tool\s*$/).click();
    await settle(fixture);

    confirmRemoval(fixture, 'Tool');
    await settle(fixture);
    http
      .expectOne(`${catalog}/tool`)
      .flush(
        { error: 'The last product or project cannot be removed.' },
        { status: 422, statusText: 'Unprocessable Entity' },
      );
    await settle(fixture);
    http.expectOne(catalog).flush(entries);
    http.expectOne(changesUrl).flush(changesPage([]));
    await settle(fixture);

    expect(text(fixture)).toContain('The last product or project cannot be removed.');
    expect(text(fixture)).toContain('Tool summary.');
  });

  it('says when the list cannot be loaded', async () => {
    const fixture = TestBed.createComponent(CatalogPage);
    fixture.detectChanges();

    http.expectOne(catalog).flush({ error: 'no' }, { status: 403, statusText: 'Forbidden' });
    http.expectOne(changesUrl).flush(changesPage([]));
    await settle(fixture);

    expect(text(fixture)).toContain('Unable to load the projects and repositories.');
  });
});
