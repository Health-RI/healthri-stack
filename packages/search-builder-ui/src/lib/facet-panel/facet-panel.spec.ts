import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  EMPTY_FACET_SEARCH,
  FacetKind,
  type FacetSearch,
  type FilterField,
  MAIN_FACET_COUNT,
  toggleValue,
} from '@health-ri/search-builder';
import { XSD, fakeSource, fieldOf } from '../../testing/fields';
import { FacetPanel } from './facet-panel';

/** The name of the `index`th of `manyFields`. */
const nameOf = (index: number): string => `f${String(index).padStart(2, '0')}`;

/** `count` fields named f00, f01, ... in that order; f01 is a date, the rest take values. */
function manyFields(count: number): FilterField[] {
  return Array.from({ length: count }, (_, index) => {
    const name = nameOf(index);
    return fieldOf(`urn:${name}`, {
      name,
      order: index,
      datatype: index === 1 ? `${XSD}date` : null,
    });
  });
}

describe('FacetPanel', () => {
  let fixture: ComponentFixture<FacetPanel>;
  let element: HTMLElement;
  let emitted: FacetSearch[];

  function render(fields: FilterField[], search: FacetSearch = EMPTY_FACET_SEARCH): void {
    fixture = TestBed.createComponent(FacetPanel);
    fixture.componentRef.setInput('fields', fields);
    fixture.componentRef.setInput('search', search);
    fixture.componentRef.setInput('source', fakeSource());
    fixture.detectChanges();
    element = fixture.nativeElement as HTMLElement;
    emitted = [];
    fixture.componentInstance.searchChange.subscribe((next) => emitted.push(next));
  }

  const facetLabels = (): string[] =>
    Array.from(element.querySelectorAll('.values-facet__label, .range-facet__label'), (node) =>
      (node.textContent ?? '').trim(),
    );
  const moreToggle = (): HTMLButtonElement =>
    element.querySelector('.facet-panel__more-toggle') as HTMLButtonElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacetPanel] }).compileComponents();
  });

  it('shows the most prominent fields, values or range as each needs, and the rest under More filters', () => {
    render(manyFields(MAIN_FACET_COUNT + 3));

    expect(facetLabels()).toHaveLength(MAIN_FACET_COUNT);
    expect(element.querySelectorAll('sb-range-facet')).toHaveLength(1);
    expect(moreToggle().textContent).toContain('(3)');
    expect(moreToggle().getAttribute('aria-expanded')).toBe('false');

    moreToggle().click();
    fixture.detectChanges();

    expect(facetLabels()).toHaveLength(MAIN_FACET_COUNT + 3);
  });

  it('opens More filters from the start when a field under it is filtered on', () => {
    const fields = manyFields(MAIN_FACET_COUNT + 1);
    render(fields, toggleValue(EMPTY_FACET_SEARCH, `urn:${nameOf(MAIN_FACET_COUNT)}`, 'x'));

    expect(moreToggle().getAttribute('aria-expanded')).toBe('true');
    expect(facetLabels()).toContain(nameOf(MAIN_FACET_COUNT));
  });

  it('finds a filter under More filters by name when there are many', () => {
    render(manyFields(MAIN_FACET_COUNT + 12));
    moreToggle().click();
    fixture.detectChanges();
    const find = element.querySelector('.facet-panel__find') as HTMLInputElement;

    find.value = 'f19';
    find.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(facetLabels().slice(MAIN_FACET_COUNT)).toEqual(['f19']);
  });

  it('applies the text when it is submitted, keeping the selections', () => {
    const search = toggleValue(EMPTY_FACET_SEARCH, 'urn:f00', 'x');
    render(manyFields(2), search);
    const input = element.querySelector('.facet-panel__search-input') as HTMLInputElement;

    input.value = 'cohort';
    input.dispatchEvent(new Event('input'));
    expect(emitted).toEqual([]);
    element.querySelector('form')?.dispatchEvent(new Event('submit'));

    expect(emitted).toEqual([{ ...search, text: 'cohort' }]);
  });

  it('emits the whole new search when a picked value is removed', () => {
    render(manyFields(2), toggleValue(EMPTY_FACET_SEARCH, 'urn:f00', 'x'));

    (element.querySelector('.values-facet__chip-remove') as HTMLButtonElement).click();

    expect(emitted).toEqual([EMPTY_FACET_SEARCH]);
  });

  it('emits a range change as a range selection', () => {
    render(manyFields(2));
    const from = element.querySelector('sb-range-facet input') as HTMLInputElement;

    from.value = '2024-01-01';
    from.dispatchEvent(new Event('input'));
    from.dispatchEvent(new Event('change'));

    expect(emitted).toEqual([
      {
        text: '',
        selections: [{ kind: FacetKind.Range, fieldPath: 'urn:f01', from: '2024-01-01', to: '' }],
      },
    ]);
  });

  it('says so when there is no field to filter on', () => {
    render([]);

    expect(element.textContent).toContain('There is no field to filter on yet');
    expect(moreToggle()).toBeNull();
  });
});
