import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { ResourceList } from './resource-list';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourcesUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`;
const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;

describe('ResourceList', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceList],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('renders the resources returned by the API', async () => {
    const fixture = TestBed.createComponent(ResourceList);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(resourcesUrl).flush([
      {
        id: '22222222-2222-2222-2222-222222222222',
        metadata_schema_version_id: '33333333-3333-3333-3333-333333333333',
        owner_subject: 'alice',
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('alice');
    expect(
      compiled.querySelector(
        `a[href="/schemas/${schemaId}/resources/22222222-2222-2222-2222-222222222222"]`,
      ),
    ).toBeTruthy();
  });

  it('shows a message when there are no resources yet', async () => {
    const fixture = TestBed.createComponent(ResourceList);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(resourcesUrl).flush([]);

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('No resources have been submitted against this schema yet.');
  });

  it('searches through SPARQL and shows a distinct empty state for no matches', async () => {
    const fixture = TestBed.createComponent(ResourceList);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(resourcesUrl).flush([
      {
        id: '22222222-2222-2222-2222-222222222222',
        metadata_schema_version_id: '33333333-3333-3333-3333-333333333333',
        owner_subject: 'alice',
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const input = compiled.querySelector('input[type="text"]') as HTMLInputElement;
    input.value = 'no-such-term';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const buttons = Array.from(compiled.querySelectorAll('button')) as HTMLButtonElement[];
    buttons.find((button) => button.textContent?.trim() === 'Search')?.click();
    // A signal change read by rxResource's own `params` callback re-triggers it through a real
    // microtask-scheduled effect queue, not synchronously within the click handler that changed
    // it - see the angular-keycloak-app skill's rxResource testing notes.
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectOne((candidate) => candidate.url === resourcesUrl).flush([
      {
        id: '22222222-2222-2222-2222-222222222222',
        metadata_schema_version_id: '33333333-3333-3333-3333-333333333333',
        owner_subject: 'alice',
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    const request = httpMock.expectOne(
      (candidate) =>
        candidate.url === searchUrl &&
        candidate.params.get('query')?.includes('no-such-term') === true,
    );
    request.flush('{"head":{"vars":["g"]},"results":{"bindings":[]}}');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(compiled.textContent).toContain('No resources match your search.');
    expect(compiled.textContent).not.toContain(
      'No resources have been submitted against this schema yet.',
    );

    // Clearing goes back to the unfiltered list without another SPARQL request.
    Array.from(compiled.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Clear')
      ?.click();
    await Promise.resolve();
    fixture.detectChanges();

    httpMock.expectOne((candidate) => candidate.url === resourcesUrl).flush([
      {
        id: '22222222-2222-2222-2222-222222222222',
        metadata_schema_version_id: '33333333-3333-3333-3333-333333333333',
        owner_subject: 'alice',
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
  });

  it('shows an error banner when the request fails', async () => {
    const fixture = TestBed.createComponent(ResourceList);
    fixture.componentRef.setInput('schemaId', schemaId);
    fixture.detectChanges();

    httpMock.expectOne(resourcesUrl).flush('boom', { status: 500, statusText: 'Internal Server Error' });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to load resources for this schema.');
  });
});
