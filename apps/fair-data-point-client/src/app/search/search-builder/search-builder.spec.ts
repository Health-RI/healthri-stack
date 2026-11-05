import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { FacetQueryParam } from '@health-ri/search-builder';
import { environment } from '../../../environments/environment';
import { SearchBuilder } from './search-builder';
import { SCHEMA_QUERY_PARAM } from './search-builder.service';

const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;
const EMPTY_SPARQL_ANSWER = JSON.stringify({ head: { vars: [] }, results: { bindings: [] } });
const schemasUrl = `${environment.apiBaseUrl}/api/metadata-schemas`;

const schemaFixture = {
  id: '11111111-1111-1111-1111-111111111111',
  label: 'Thing Schema',
  version: '1.0.0',
  abstract_schema: false,
  resource_count: 0,
  created_at: '2026-01-01T00:00:00Z',
  target_classes: ['http://example.org/Thing'],
};

const resourceFixture = {
  id: '22222222-2222-2222-2222-222222222222',
  owner_subject: 'alice',
  state: 'published',
  created_at: '2026-01-01T00:00:00Z',
  schema_links: [],
};

async function settle(): Promise<void> {
  await Promise.resolve();
}

/** Lets a navigation the component started finish. */
async function navigated(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await settle();
}

describe('SearchBuilder', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SearchBuilder],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('lists available schemas and the unfiltered resource list', async () => {
    const fixture = TestBed.createComponent(SearchBuilder);
    fixture.detectChanges();

    httpMock.expectOne((request) => request.url === schemasUrl).flush([schemaFixture]);
    httpMock
      .expectOne((request) => request.url === resourcesUrl && !request.params.has('schema_ids'))
      .flush([resourceFixture]);
    await settle();
    fixture.detectChanges();
    await settle();
    // Which properties the listed resources use, asked once there are any.
    httpMock.expectOne((request) => request.url === searchUrl).flush(EMPTY_SPARQL_ANSWER);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Thing Schema');
    expect(compiled.textContent).toContain('alice');
  });

  it('puts the schemas selected in the URL, which scopes the resource list', async () => {
    const fixture = TestBed.createComponent(SearchBuilder);
    fixture.detectChanges();

    httpMock.expectOne((request) => request.url === schemasUrl).flush([schemaFixture]);
    httpMock
      .expectOne((request) => request.url === resourcesUrl && !request.params.has('schema_ids'))
      .flush([]);
    await settle();
    fixture.detectChanges();

    const select = fixture.nativeElement.querySelector('select') as HTMLSelectElement;
    const option = select.querySelector('option') as HTMLOptionElement;
    option.selected = true;
    select.dispatchEvent(new Event('change'));
    await navigated();
    fixture.detectChanges();

    expect(TestBed.inject(Router).url).toBe(`/?${SCHEMA_QUERY_PARAM}=${schemaFixture.id}`);
    httpMock.expectOne(`${schemasUrl}/${schemaFixture.id}`).flush(schemaFixture);
    httpMock.expectOne(`${schemasUrl}/${schemaFixture.id}/effective-shacl`).flush('');
    httpMock
      .expectOne(
        (request) =>
          request.url === resourcesUrl && request.params.get('schema_ids') === schemaFixture.id,
      )
      .flush([resourceFixture]);
    await settle();
    fixture.detectChanges();
    await settle();
    httpMock.expectOne((request) => request.url === searchUrl).flush(EMPTY_SPARQL_ANSWER);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('alice');
  });

  it('shows an error banner when the resource list fails to load', async () => {
    const fixture = TestBed.createComponent(SearchBuilder);
    fixture.detectChanges();

    httpMock.expectOne((request) => request.url === schemasUrl).flush([]);
    httpMock
      .expectOne((request) => request.url === resourcesUrl)
      .flush('boom', { status: 500, statusText: 'Internal Server Error' });
    await settle();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Unable to run this search.',
    );
  });

  it('puts a submitted text search in the URL, keeping the selected schemas', async () => {
    await TestBed.inject(Router).navigateByUrl(`/?${SCHEMA_QUERY_PARAM}=${schemaFixture.id}`);
    const fixture = TestBed.createComponent(SearchBuilder);
    fixture.detectChanges();
    httpMock.expectOne((request) => request.url === schemasUrl).flush([schemaFixture]);
    httpMock.expectOne(`${schemasUrl}/${schemaFixture.id}`).flush(schemaFixture);
    httpMock.expectOne(`${schemasUrl}/${schemaFixture.id}/effective-shacl`).flush('');
    httpMock.expectOne((request) => request.url === resourcesUrl).flush([]);
    await settle();
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector(
      '.facet-panel__search-input',
    ) as HTMLInputElement;
    input.value = 'cohort';
    input.dispatchEvent(new Event('input'));
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await navigated();

    expect(TestBed.inject(Router).url).toBe(
      `/?${FacetQueryParam.text}=cohort&${SCHEMA_QUERY_PARAM}=${schemaFixture.id}`,
    );
  });
});
