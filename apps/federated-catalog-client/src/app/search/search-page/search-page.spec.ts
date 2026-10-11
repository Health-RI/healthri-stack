import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ConfigService } from '../../core/config.service';
import type { SearchResponse } from '../catalog-search.model';
import type { SearchFieldsResponse } from '../search-fields.model';
import { SearchPage } from './search-page';

const TITLE = 'http://purl.org/dc/terms/title';
const ALPHA = 'https://alpha.example';
const BETA = 'https://beta.example';

const fields: SearchFieldsResponse = {
  fields: [
    {
      path: TITLE,
      representative_shape: { path: TITLE, name: 'Title' },
      origins: [],
      has_datatype_conflict: false,
    },
  ],
  sources: [],
};

const answer: SearchResponse = {
  results: [
    {
      iri: 'urn:r1',
      values: [{ path: TITLE, name: 'Title', values: ['Cohort study'] }],
      found_at: [{ label: 'Alpha', base_url: ALPHA }],
    },
    {
      iri: 'urn:r2',
      values: [{ path: TITLE, name: 'Title', values: ['Cohort registry'] }],
      found_at: [{ label: 'Beta', base_url: BETA }],
    },
  ],
  sources: [
    { id: '1', label: 'Alpha', status: 'answered', children: [] },
    { id: '2', label: 'Beta', status: 'answered', children: [] },
  ],
};

describe('SearchPage', () => {
  let httpMock: HttpTestingController;
  let apiBase: string;
  let fixture: ComponentFixture<SearchPage>;
  let root: HTMLElement;

  async function settle(): Promise<void> {
    await Promise.resolve();
    fixture.detectChanges();
  }

  /** Renders the page with its fields loaded. */
  async function render(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [SearchPage],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    apiBase = TestBed.inject(ConfigService).apiBaseUrl;
    fixture = TestBed.createComponent(SearchPage);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    httpMock.expectOne(`${apiBase}/api/search/fields`).flush(fields);
    await settle();
  }

  /** Fills the first filter row with "Title contains cohort", as a user would. */
  function fillTitleContainsCohort(): void {
    const field = root.querySelector('.filter-row__field') as HTMLSelectElement;
    field.value = TITLE;
    field.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const operator = root.querySelector('.filter-row__operator') as HTMLSelectElement;
    operator.value = 'contains';
    operator.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const value = root.querySelector('ui-dropdown input') as HTMLInputElement;
    value.value = 'cohort';
    value.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  const button = (label: string): HTMLButtonElement =>
    Array.from(root.querySelectorAll('button')).find(
      (candidate) => candidate.textContent.trim() === label,
    ) as HTMLButtonElement;

  async function runSearch(response: SearchResponse = answer): Promise<void> {
    button('Search').click();
    // The search is a resource reacting to a signal, which takes one microtask to start.
    await settle();
    httpMock.expectOne(`${apiBase}/api/search`).flush(response);
    await settle();
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('sends the filters a user filled in, and shows each result with its values and origin', async () => {
    await render();
    fillTitleContainsCohort();

    button('Search').click();
    await settle();
    const request = httpMock.expectOne(`${apiBase}/api/search`);
    expect(request.request.body).toEqual({
      filters: [{ field_path: TITLE, operator: 'contains', value: 'cohort', value_to: null }],
    });
    request.flush(answer);
    await settle();

    expect(root.textContent).toContain('Results (2)');
    expect(root.textContent).toContain('urn:r1');
    expect(root.textContent).toContain('Title');
    expect(root.textContent).toContain('Cohort study');
    expect(root.querySelector('tbody tr:first-child .badge')?.textContent).toContain('Alpha');
  });

  it('hides the results found only at an FDP that is unticked', async () => {
    await render();
    await runSearch();

    const beta = Array.from(root.querySelectorAll('fieldset input')).at(1) as HTMLInputElement;
    beta.click();
    await settle();

    expect(root.textContent).toContain('Results (1)');
    expect(root.textContent).toContain('urn:r1');
    expect(root.textContent).not.toContain('urn:r2');
  });

  it('warns that results may be incomplete when a source did not answer, and says which', async () => {
    await render();
    await runSearch({
      results: [],
      sources: [
        { id: '1', label: 'Alpha', status: 'answered', children: [] },
        { id: '2', label: 'Down', status: 'timed_out', children: [] },
      ],
    });

    expect(root.textContent).toContain('Some sources did not answer');
    expect(root.textContent).toContain('No resources match this search.');
    expect(root.textContent).toContain('Down');
    expect(root.textContent).toContain('Timed out');
  });

  it("shows the server's reason when it refuses a search", async () => {
    await render();
    button('Search').click();
    await settle();

    httpMock
      .expectOne(`${apiBase}/api/search`)
      .flush({ error: 'invalid search: nope' }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(root.textContent).toContain('invalid search: nope');
  });

  it('clears the results when the filters are cleared', async () => {
    await render();
    await runSearch();

    button('Clear').click();
    await settle();

    expect(root.textContent).not.toContain('Results (');
  });
});
