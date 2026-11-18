import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import type { ResourceSummary } from '../resource.model';
import { OtherRecords } from './other-records';

const DATASET_IRI = 'https://data.example/datasets/cohort';
const listUrl = `${environment.apiBaseUrl}/api/resources`;

function summary(
  id: string,
  title: string,
  subjectIri: string | null = DATASET_IRI,
): ResourceSummary {
  return {
    id,
    owned_by_me: true,
    state: 'published',
    title,
    types: [],
    subject_iri: subjectIri,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    schema_links: [],
  };
}

describe('OtherRecords', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OtherRecords],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  async function render(
    resource: ResourceSummary,
    page?: { items: ResourceSummary[]; total: number },
  ): Promise<ComponentFixture<OtherRecords>> {
    const fixture = TestBed.createComponent(OtherRecords);
    fixture.componentRef.setInput('resource', resource);
    fixture.detectChanges();
    if (page !== undefined) {
      const request = httpMock.expectOne((candidate) => candidate.url === listUrl);
      expect(request.request.params.get('subject_iri')).toBe(DATASET_IRI);
      request.flush({ ...page, page: 1, page_size: 10 });
      await Promise.resolve();
      fixture.detectChanges();
    }
    return fixture;
  }

  it('names the other records describing the same dataset, not the record itself', async () => {
    const self = summary('self', 'Cohort (Health-RI)');
    const fixture = await render(self, {
      items: [self, summary('other', 'Cohort (DCAT-AP)')],
      total: 2,
    });

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h2')?.textContent).toContain('Another record describes');
    const links = Array.from(element.querySelectorAll('a'), (link) => link.textContent?.trim());
    expect(links).toEqual(['Cohort (DCAT-AP)']);
    expect(element.textContent).toContain(DATASET_IRI);
  });

  it('shows nothing when the record is the only one describing its dataset', async () => {
    const self = summary('self', 'Cohort');
    const fixture = await render(self, { items: [self], total: 1 });

    expect((fixture.nativeElement as HTMLElement).querySelector('aside')).toBeNull();
  });

  it('asks nothing for a record whose node has no web address to share', async () => {
    const fixture = await render(summary('self', 'Anonymous', null));

    httpMock.expectNone((candidate) => candidate.url === listUrl);
    expect((fixture.nativeElement as HTMLElement).querySelector('aside')).toBeNull();
  });

  it('counts the others it does not name', async () => {
    const self = summary('self', 'Cohort');
    const named = Array.from({ length: 9 }, (_, index) => summary(`o${index}`, `Copy ${index}`));
    const fixture = await render(self, { items: [self, ...named], total: 13 });

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('and 3 more.');
  });
});
