import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { SchemaDrafts } from './schema-drafts';

const draftsUrl = `${environment.apiBaseUrl}/api/metadata-schemas/drafts`;

function draft(id: string, label: string, released: boolean): Record<string, unknown> {
  return {
    schema_id: id,
    label,
    abstract_schema: false,
    released,
    created_by: 'testuser',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

describe('SchemaDrafts', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SchemaDrafts],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('lists the open drafts, each leading to its editor, and says which were never released', async () => {
    const fixture = TestBed.createComponent(SchemaDrafts);
    fixture.detectChanges();

    const request = httpMock.expectOne((candidate) => candidate.url === draftsUrl);
    expect(request.request.params.get('page')).toBe('1');
    expect(request.request.params.get('page_size')).toBe('25');
    request.flush({
      items: [draft('a-1', 'Brand new', false), draft('b-2', 'Next version', true)],
      total: 2,
      page: 1,
      page_size: 25,
    });
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const links = Array.from(element.querySelectorAll('tbody td:first-child a'));
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Brand new', 'Next version']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/schemas/a-1/draft',
      '/schemas/b-2/draft',
    ]);
    expect(element.textContent).toContain('Never released');
    expect(element.textContent).toContain('A new version of a released schema');
  });

  it('says so when no draft is open, with a way to start one', async () => {
    const fixture = TestBed.createComponent(SchemaDrafts);
    fixture.detectChanges();

    httpMock
      .expectOne((candidate) => candidate.url === draftsUrl)
      .flush({ items: [], total: 0, page: 1, page_size: 25 });
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('No schema has an open draft.');
    expect(element.querySelector('a[href="/schemas/create"]')).not.toBeNull();
  });
});
