import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SparqlMediaType } from '../../core/sparql-media-type';
import { SearchPage } from './search-page';

const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;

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

  it('does not request anything until a query is run', () => {
    TestBed.createComponent(SearchPage).detectChanges();
    httpMock.expectNone(() => true);
  });

  it('runs the query text with the negotiated JSON Accept header and renders bindings', async () => {
    const fixture = TestBed.createComponent(SearchPage);
    fixture.detectChanges();

    const textarea = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = 'SELECT * WHERE { ?s ?p ?o }';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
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
    const fixture = TestBed.createComponent(SearchPage);
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();

    httpMock
      .expectOne((req) => req.url === searchUrl)
      .flush('boom', { status: 400, statusText: 'Bad Request' });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to run this SPARQL query.');
  });
});
