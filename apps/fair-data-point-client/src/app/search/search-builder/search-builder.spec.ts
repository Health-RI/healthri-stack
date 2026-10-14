import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SearchBuilder } from './search-builder';

const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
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

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Thing Schema');
    expect(compiled.textContent).toContain('alice');
  });

  it('scopes the resource list once a schema is selected', async () => {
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
    await settle();
    fixture.detectChanges();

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

  it('adds and removes filter rows', async () => {
    const fixture = TestBed.createComponent(SearchBuilder);
    fixture.detectChanges();
    httpMock.expectOne((request) => request.url === schemasUrl).flush([]);
    httpMock.expectOne((request) => request.url === resourcesUrl).flush([]);
    await settle();
    fixture.detectChanges();

    const addButton = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (button) => (button as HTMLButtonElement).textContent?.trim() === '+ Add filter',
    ) as HTMLButtonElement;
    addButton.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('sb-filter-row-editor').length).toBe(2);
  });
});
