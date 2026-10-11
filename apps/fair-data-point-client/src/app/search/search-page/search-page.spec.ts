import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SparqlMediaType } from '../../core/sparql-media-type';
import { SearchPage } from './search-page';

const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;
const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;

async function settle(): Promise<void> {
  await Promise.resolve();
}

describe('SearchPage', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SearchPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /**
   * The Builder tab is the default view, and mounts `fdp-search-builder` immediately — which
   * fetches the schema list and the unscoped resource list on its own, regardless of which tab
   * the test actually cares about. Every test flushes those first.
   */
  async function createAndFlushBuilderTab() {
    const fixture = TestBed.createComponent(SearchPage);
    fixture.detectChanges();
    httpMock.expectOne((request) => request.url === schemasUrl).flush([]);
    httpMock.expectOne((request) => request.url === resourcesUrl).flush([]);
    await settle();
    fixture.detectChanges();
    return fixture;
  }

  function clickTab(
    fixture: ReturnType<typeof TestBed.createComponent<SearchPage>>,
    label: 'Builder' | 'Advanced',
  ) {
    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    buttons.find((button) => button.textContent?.trim() === label)?.click();
    fixture.detectChanges();
  }

  it('shows the Builder tab by default', async () => {
    const fixture = await createAndFlushBuilderTab();
    expect(fixture.nativeElement.querySelector('fdp-search-builder')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('textarea')).toBeFalsy();
  });

  it('does not run a plaintext query until one is submitted on the Advanced tab', async () => {
    const fixture = await createAndFlushBuilderTab();
    clickTab(fixture, 'Advanced');
    httpMock.expectNone(searchUrl);
  });

  it('runs the query text with the negotiated JSON Accept header and renders bindings', async () => {
    const fixture = await createAndFlushBuilderTab();
    clickTab(fixture, 'Advanced');

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'SELECT * WHERE { ?s ?p ?o }';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    buttons.find((button) => button.textContent?.trim() === 'Run query')?.click();
    fixture.detectChanges();

    const request = httpMock.expectOne(
      (req) => req.url === searchUrl && req.params.get('query') === 'SELECT * WHERE { ?s ?p ?o }',
    );
    expect(request.request.headers.get('Accept')).toBe(SparqlMediaType.resultsJson);
    request.flush(
      JSON.stringify({
        head: { vars: ['s'] },
        results: { bindings: [{ s: { type: 'uri', value: 'https://example.org/a' } }] },
      }),
    );

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('https://example.org/a');
  });

  it('shows an error banner when the query fails', async () => {
    const fixture = await createAndFlushBuilderTab();
    clickTab(fixture, 'Advanced');

    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    buttons.find((button) => button.textContent?.trim() === 'Run query')?.click();
    fixture.detectChanges();

    httpMock
      .expectOne((req) => req.url === searchUrl)
      .flush('boom', { status: 400, statusText: 'Bad Request' });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to run this SPARQL query.');
  });

  it('switching tabs preserves the plaintext query text', async () => {
    const fixture = await createAndFlushBuilderTab();
    clickTab(fixture, 'Advanced');

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'SELECT * WHERE { ?s ?p ?o }';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Switching back to Builder remounts `fdp-search-builder`, which re-fetches its own
    // (component-scoped) schema list - unlike `SearchBuilderService`'s state, which is
    // root-provided and persists across the remount.
    clickTab(fixture, 'Builder');
    httpMock.expectOne((request) => request.url === schemasUrl).flush([]);
    clickTab(fixture, 'Advanced');

    expect((fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'SELECT * WHERE { ?s ?p ?o }',
    );
  });

  it('"Copy from builder" fills the Advanced tab with the builder\'s generated query', async () => {
    const fixture = await createAndFlushBuilderTab();
    clickTab(fixture, 'Advanced');

    const buttons = Array.from(
      fixture.nativeElement.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    buttons.find((button) => button.textContent?.trim() === 'Copy from builder')?.click();
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toContain('Scoped to: no schema selected');
  });
});
