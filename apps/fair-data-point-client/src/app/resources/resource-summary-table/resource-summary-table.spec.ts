import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ResourceSummary } from '../resource.model';
import { ResourceSummaryTable } from './resource-summary-table';

const schemaId = '11111111-1111-1111-1111-111111111111';

function resourceFixture(): ResourceSummary {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    owner_subject: 'alice',
    state: 'published',
    created_at: '2026-01-01T00:00:00Z',
    schema_links: [
      { schema_id: schemaId, metadata_schema_version_id: 'v1', version: '1.0.0', label: 'Thing' },
    ],
  };
}

describe('ResourceSummaryTable', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResourceSummaryTable],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('renders a row per resource, linking to /resources/:id by default', () => {
    const fixture = TestBed.createComponent(ResourceSummaryTable);
    fixture.componentRef.setInput('resources', [resourceFixture()]);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('alice');
    expect(compiled.textContent).toContain('Thing v1.0.0');
    expect(compiled.querySelector(`a[href="/resources/${resourceFixture().id}"]`)).toBeTruthy();
  });

  it('uses a custom resourceLink function when given one', () => {
    const fixture = TestBed.createComponent(ResourceSummaryTable);
    fixture.componentRef.setInput('resources', [resourceFixture()]);
    fixture.componentRef.setInput('resourceLink', (id: string) => [
      '/schemas',
      schemaId,
      'resources',
      id,
    ]);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(
      compiled.querySelector(`a[href="/schemas/${schemaId}/resources/${resourceFixture().id}"]`),
    ).toBeTruthy();
  });

  it('shows "none" for a resource with no linked schemas', () => {
    const fixture = TestBed.createComponent(ResourceSummaryTable);
    fixture.componentRef.setInput('resources', [{ ...resourceFixture(), schema_links: [] }]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('none');
  });
});
