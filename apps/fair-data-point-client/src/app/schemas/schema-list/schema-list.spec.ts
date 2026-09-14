import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaList } from './schema-list';

describe('SchemaList', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaList],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('renders the schemas returned by the API', async () => {
    const fixture = TestBed.createComponent(SchemaList);
    fixture.detectChanges();

    httpMock.expectOne(`${environment.apiBaseUrl}/api/metadata-schemas`).flush([
      {
        id: '11111111-1111-1111-1111-111111111111',
        label: 'Dataset',
        version: '1.0.0',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        abstract_schema: false,
        created_at: '2026-01-01T00:00:00Z',
        resource_count: 3,
      },
    ]);

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Dataset');
    expect(
      compiled.querySelector('a[href="/schemas/11111111-1111-1111-1111-111111111111"]'),
    ).toBeTruthy();

    const resourcesLink = compiled.querySelector(
      'a[href="/schemas/11111111-1111-1111-1111-111111111111/resources"]',
    );
    expect(resourcesLink?.textContent?.trim()).toBe('3');
  });

  it('filters the already-loaded list client-side, without any new request', async () => {
    const fixture = TestBed.createComponent(SchemaList);
    fixture.detectChanges();

    httpMock.expectOne(`${environment.apiBaseUrl}/api/metadata-schemas`).flush([
      {
        id: '11111111-1111-1111-1111-111111111111',
        label: 'Dataset',
        version: '1.0.0',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        abstract_schema: false,
        created_at: '2026-01-01T00:00:00Z',
        resource_count: 3,
      },
      {
        id: '22222222-2222-2222-2222-222222222222',
        label: 'Base Entity',
        version: '1.0.0',
        target_classes: ['http://www.w3.org/ns/dcat#Dataset'],
        abstract_schema: true,
        created_at: '2026-01-01T00:00:00Z',
        resource_count: 0,
      },
    ]);

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Dataset');
    expect(compiled.textContent).toContain('Base Entity');

    const input = compiled.querySelector('input[type="text"]') as HTMLInputElement;
    input.value = 'base';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    httpMock.verify();
    // Not a plain "does the page still say Dataset anywhere" check - Base Entity's own row also
    // renders a dcat#Dataset target-class IRI, so that substring alone can't tell the rows apart.
    expect(
      compiled.querySelector('a[href="/schemas/22222222-2222-2222-2222-222222222222"]'),
    ).toBeTruthy();
    expect(
      compiled.querySelector('a[href="/schemas/11111111-1111-1111-1111-111111111111"]'),
    ).toBeNull();

    input.value = 'no-such-schema';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(compiled.textContent).toContain('No schemas match your filter.');
  });

  it('shows a message when there are no schemas yet', async () => {
    const fixture = TestBed.createComponent(SchemaList);
    fixture.detectChanges();

    httpMock.expectOne(`${environment.apiBaseUrl}/api/metadata-schemas`).flush([]);

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('No metadata schemas have been registered yet.');
  });

  it('shows an error banner when the request fails', async () => {
    const fixture = TestBed.createComponent(SchemaList);
    fixture.detectChanges();

    httpMock
      .expectOne(`${environment.apiBaseUrl}/api/metadata-schemas`)
      .flush('boom', { status: 500, statusText: 'Internal Server Error' });

    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Unable to load metadata schemas.');
  });
});
