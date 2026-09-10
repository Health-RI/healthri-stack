import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { ResourceList } from './resource-list';

const schemaId = '11111111-1111-1111-1111-111111111111';
const resourcesUrl = `${environment.apiBaseUrl}/api/metadata-schemas/${schemaId}/resources`;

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
