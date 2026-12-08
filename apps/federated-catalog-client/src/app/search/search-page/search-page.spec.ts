import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ConfigService } from '../../core/config.service';
import type { SearchResponse } from '../catalog-search.model';
import type { SearchFieldsResponse } from '../search-fields.model';
import { SearchPage } from './search-page';

const TITLE = 'http://purl.org/dc/terms/title';
const THEME = 'http://www.w3.org/ns/dcat#theme';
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
    {
      path: THEME,
      representative_shape: { path: THEME, name: 'Theme', node_kind: 'IRI' },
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

  /**
   * Lets a navigation the page started finish, and the search it triggers start. Not
   * `whenStable()`: that waits for the pending search request, which only the test can answer.
   */
  async function navigated(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    await settle();
  }

  /**
   * Opens the page at `url` (its query is the search), with its fields loaded; returns the search
   * request it makes, unanswered.
   */
  async function render(url = '/search') {
    await TestBed.configureTestingModule({
      imports: [SearchPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'search', component: SearchPage }]),
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    apiBase = TestBed.inject(ConfigService).apiBaseUrl;
    await TestBed.inject(Router).navigateByUrl(url);
    fixture = TestBed.createComponent(SearchPage);
    root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    httpMock.expectOne(`${apiBase}/api/search/fields`).flush(fields);
    await settle();
    return httpMock.expectOne(`${apiBase}/api/search`);
  }

  /** Answers the search the page just made, and lets the page show it. */
  async function answerSearch(response: SearchResponse = answer): Promise<void> {
    httpMock.expectOne(`${apiBase}/api/search`).flush(response);
    await settle();
  }

  afterEach(() => {
    httpMock.verify();
  });

  it('lists resources straight away, with each result, its values and origin', async () => {
    const search = await render();
    expect(search.request.body).toEqual({ text: null, facets: [] });
    search.flush(answer);
    await settle();

    expect(root.querySelector('sb-search-summary')?.textContent).toContain('2 resources');
    expect(root.textContent).not.toContain('Clear all filters');
    expect(root.textContent).toContain('urn:r1');
    expect(root.textContent).toContain('Cohort study');
    expect(root.querySelector('tbody tr:first-child .badge')?.textContent).toContain('Alpha');
  });

  it('runs the search a URL holds, so a search can be shared as a link', async () => {
    const search = await render(`/search?q=cohort&v=${encodeURIComponent(`${THEME}|urn:health`)}`);

    expect(search.request.body).toEqual({
      text: 'cohort',
      facets: [{ kind: 'values', field_path: THEME, values: ['urn:health'] }],
    });
    search.flush(answer);
    await settle();
    expect(root.textContent).toContain('Clear all filters');
  });

  it('puts a change in the facet panel in the URL, which runs the search again', async () => {
    (await render()).flush(answer);
    await settle();
    const input = root.querySelector('.facet-panel__search-input') as HTMLInputElement;

    input.value = 'registry';
    input.dispatchEvent(new Event('input'));
    root.querySelector('form')?.dispatchEvent(new Event('submit'));
    await navigated();

    expect(TestBed.inject(Router).url).toBe('/search?q=registry');
    const search = httpMock.expectOne(`${apiBase}/api/search`);
    expect(search.request.body).toEqual({ text: 'registry', facets: [] });
    search.flush(answer);
    await settle();
  });

  it('clears every filter from the URL', async () => {
    (await render('/search?q=cohort')).flush(answer);
    await settle();

    (root.querySelector('.search-summary__clear') as HTMLButtonElement).click();
    await navigated();

    expect(TestBed.inject(Router).url).toBe('/search');
    await answerSearch();
  });

  it('hides the results found only at a Metadata Point that is unticked', async () => {
    (await render()).flush(answer);
    await settle();

    const beta = root.querySelectorAll<HTMLInputElement>('.search-page__origins input')[1];
    beta.click();
    await settle();

    expect(root.querySelector('sb-search-summary')?.textContent).toContain('1 resource');
    expect(root.textContent).toContain('urn:r1');
    expect(root.textContent).not.toContain('urn:r2');
  });

  it('warns that results may be incomplete when a source did not answer, and says which', async () => {
    (await render()).flush({
      results: [],
      sources: [
        { id: '1', label: 'Alpha', status: 'answered', children: [] },
        { id: '2', label: 'Down', status: 'timed_out', children: [] },
      ],
    });
    await settle();

    expect(root.textContent).toContain('Some sources did not answer');
    expect(root.textContent).toContain('No resources match this search.');
    expect(root.textContent).toContain('Down');
    expect(root.textContent).toContain('Timed out');
  });

  it("shows the server's reason when it refuses a search, with a way out", async () => {
    (await render('/search?q=x')).flush(
      { error: 'invalid search: nope' },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();

    expect(root.textContent).toContain('invalid search: nope');
    expect(root.querySelector('.search-page__reset')?.textContent).toContain('Clear all filters');
  });
});
