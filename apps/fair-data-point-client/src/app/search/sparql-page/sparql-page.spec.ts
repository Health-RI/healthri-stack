import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SparqlMediaType } from '../../core/sparql-media-type';
import { SparqlPage } from './sparql-page';

const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;
const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const typesUrl = `${environment.apiBaseUrl}/api/resources/types`;
const usedFieldsUrl = `${environment.apiBaseUrl}/api/resources/facets/used-fields`;

function buttonLabelled(root: HTMLElement, label: string): HTMLButtonElement | undefined {
  return (Array.from(root.querySelectorAll('button')) as HTMLButtonElement[]).find(
    (button) => button.textContent?.trim() === label,
  );
}

describe('SparqlPage', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SparqlPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  /**
   * The page shares `SearchBuilderService` with the catalogue (for "Copy from catalogue"), which
   * loads the resource types, the first page of resources and the fields in use as soon as it
   * exists - whichever page asked.
   */
  function createPage() {
    const fixture = TestBed.createComponent(SparqlPage);
    fixture.detectChanges();
    httpMock.expectOne(typesUrl).flush([]);
    httpMock
      .expectOne((request) => request.url === resourcesUrl)
      .flush({ items: [], total: 0, page: 1, page_size: 25 });
    httpMock.expectOne(usedFieldsUrl).flush([]);
    return fixture;
  }

  it('does not run a query until one is submitted', () => {
    createPage();
    httpMock.expectNone(searchUrl);
  });

  it('runs the query text with the negotiated JSON Accept header and renders bindings', async () => {
    const fixture = createPage();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'SELECT * WHERE { ?s ?p ?o }';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonLabelled(fixture.nativeElement, 'Run query')?.click();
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

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('https://example.org/a');
  });

  it('shows an error banner when the query fails', async () => {
    const fixture = createPage();

    buttonLabelled(fixture.nativeElement, 'Run query')?.click();
    fixture.detectChanges();

    httpMock
      .expectOne((req) => req.url === searchUrl)
      .flush('boom', { status: 400, statusText: 'Bad Request' });

    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Unable to run this SPARQL query.',
    );
  });

  it('"Copy from catalogue" fills the editor with the catalogue\'s generated query', () => {
    const fixture = createPage();

    buttonLabelled(fixture.nativeElement, 'Copy from catalogue')?.click();
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toContain('Scoped to: no schema selected');
  });
});
