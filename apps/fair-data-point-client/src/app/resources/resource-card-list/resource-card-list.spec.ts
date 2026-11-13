import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Me } from '../../core/me.model';
import type { ResourceSummary } from '../resource.model';
import { ResourceCardList } from './resource-card-list';

function summary(overrides: Partial<ResourceSummary> = {}): ResourceSummary {
  return {
    id: 'r1',
    owner_subject: 'sub-1',
    owner_name: 'alice',
    state: 'published',
    title: 'COVID-19 Cohort',
    description: 'A cohort of patients.',
    types: ['http://www.w3.org/ns/dcat#Dataset'],
    match_snippet: null,
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-12T10:00:00Z',
    schema_links: [
      { schema_id: 's1', metadata_schema_version_id: 'v1', version: '3.0.0', label: 'DCAT-AP' },
    ],
    ...overrides,
  };
}

function render(
  resources: ResourceSummary[],
  inputs: { searchTerm?: string; me?: Pick<Me, 'sub'> } = {},
): HTMLElement {
  const fixture = TestBed.createComponent(ResourceCardList);
  fixture.componentRef.setInput('resources', resources);
  if (inputs.searchTerm !== undefined) {
    fixture.componentRef.setInput('searchTerm', inputs.searchTerm);
  }
  if (inputs.me !== undefined) {
    fixture.componentRef.setInput('me', inputs.me);
  }
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ResourceCardList', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceCardList],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('shows the title as a link to the resource, with its type and schema', () => {
    const element = render([summary()]);

    const link = element.querySelector('a');
    expect(link?.textContent?.trim()).toBe('COVID-19 Cohort');
    expect(link?.getAttribute('href')).toBe('/resources/r1');
    expect(element.textContent).toContain('Dataset');
    expect(element.textContent).not.toContain('dcat#');
    expect(element.textContent).toContain('DCAT-AP v3.0.0');
  });

  it('never shows the id in place of a missing title', () => {
    const element = render([summary({ title: null })]);

    expect(element.querySelector('a')?.textContent?.trim()).toBe('Untitled resource');
    expect(element.textContent).not.toContain('r1');
  });

  it('says so when a resource conforms to no schema', () => {
    expect(render([summary({ schema_links: [] })]).textContent).toContain('No schema');
  });

  it('highlights the search term in the title and the description', () => {
    const element = render([summary()], { searchTerm: 'cohort' });

    const marks = Array.from(element.querySelectorAll('mark'), (mark) => mark.textContent);
    expect(marks).toEqual(['Cohort', 'cohort']);
  });

  it('shows where a search matched outside the title and description', () => {
    const element = render([summary({ match_snippet: 'Identifier HRI-COVID19' })], {
      searchTerm: 'covid',
    });

    const snippet = element.querySelector('.resource-card-list__snippet');
    expect(snippet?.textContent).toContain('HRI-COVID19');
    expect(snippet?.querySelector('mark')?.textContent).toBe('COVID');
  });

  it('labels the current user\'s own resources "You"', () => {
    const element = render([summary()], { me: { sub: 'sub-1' } });

    expect(element.querySelector('.resource-card-list__meta')?.textContent).toContain('You ·');
  });
});
