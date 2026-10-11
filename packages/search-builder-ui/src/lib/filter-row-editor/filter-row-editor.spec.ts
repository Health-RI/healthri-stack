import { TestBed } from '@angular/core/testing';
import type { PropertyShape } from '@health-ri/shacl-form';
import type { FilterField, FilterRow as FilterRowModel } from '@health-ri/search-builder';
import { FilterOperator, createEmptyFilterRow } from '@health-ri/search-builder';
import { of } from 'rxjs';
import type { ValueSuggester } from '../value-suggester';
import { FilterRowEditor } from './filter-row-editor';

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';

function shapeOf(overrides: Partial<PropertyShape>): PropertyShape {
  return {
    path: 'urn:test:path',
    name: null,
    datatype: null,
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: null,
    order: null,
    editor: null,
    ...overrides,
  };
}

const titleField: FilterField = {
  path: 'urn:dct:title',
  origins: [],
  representativeShape: shapeOf({ path: 'urn:dct:title', name: 'Title', datatype: XSD_STRING }),
  hasDatatypeConflict: false,
};

const activeField: FilterField = {
  path: 'urn:example:active',
  origins: [],
  representativeShape: shapeOf({
    path: 'urn:example:active',
    name: 'Active',
    datatype: 'http://www.w3.org/2001/XMLSchema#boolean',
  }),
  hasDatatypeConflict: false,
};

const createdField: FilterField = {
  path: 'urn:dct:created',
  origins: [],
  representativeShape: shapeOf({
    path: 'urn:dct:created',
    name: 'Created',
    datatype: 'http://www.w3.org/2001/XMLSchema#date',
  }),
  hasDatatypeConflict: false,
};

describe('FilterRowEditor', () => {
  const suggest = jest.fn<ReturnType<ValueSuggester>, Parameters<ValueSuggester>>(() =>
    of(['Existing Title']),
  );

  beforeEach(async () => {
    suggest.mockClear();
    await TestBed.configureTestingModule({ imports: [FilterRowEditor] }).compileComponents();
  });

  /**
   * Creates a `FilterRowEditor`, and wires `changed` back into the `row` input the same way an
   * owner's real `(changed)` binding does - without this, `row()` never reflects a field/
   * operator/value change made through the DOM, which the debounced suggestion lookup
   * (`selectedField()`) depends on.
   */
  function setup(
    row: FilterRowModel,
    fields: FilterField[] = [titleField, activeField, createdField],
  ) {
    const fixture = TestBed.createComponent(FilterRowEditor);
    let currentRow = row;
    fixture.componentRef.setInput('row', currentRow);
    fixture.componentRef.setInput('fields', fields);
    fixture.componentRef.setInput('suggest', suggest);
    fixture.componentInstance.changed.subscribe((patch) => {
      currentRow = { ...currentRow, ...patch };
      fixture.componentRef.setInput('row', currentRow);
    });
    fixture.detectChanges();
    return fixture;
  }

  // Real timers, not `jest.useFakeTimers()`: this workspace is zoneless, and advancing fake timers
  // alone didn't reliably drive RxJS's `debounceTime` scheduler through - waiting out the real
  // 300ms debounce is simpler and just as fast in practice.
  const waitOutDebounce = (): Promise<unknown> =>
    new Promise((resolve) => setTimeout(resolve, 350));

  it('emits a reset patch when the field selection changes', () => {
    const fixture = setup(createEmptyFilterRow());
    let emitted: Partial<FilterRowModel> | undefined;
    fixture.componentInstance.changed.subscribe((patch) => (emitted = patch));

    const select = fixture.nativeElement.querySelector('.filter-row__field') as HTMLSelectElement;
    select.value = 'urn:dct:title';
    select.dispatchEvent(new Event('change'));

    expect(emitted).toEqual({ fieldPath: 'urn:dct:title', operator: null, value: '', valueTo: '' });
  });

  it('offers only the operators valid for the selected field widget', () => {
    const fixture = setup({ ...createEmptyFilterRow(), fieldPath: 'urn:example:active' });

    const options = Array.from(
      fixture.nativeElement.querySelectorAll('.filter-row__operator option'),
    ) as HTMLOptionElement[];
    const values = options.map((option) => option.value).filter((value) => value !== '');

    expect(values).toEqual([FilterOperator.Is]);
  });

  it('shows two date inputs for the between operator, one for any other date operator', () => {
    const between = setup({
      ...createEmptyFilterRow(),
      fieldPath: 'urn:dct:created',
      operator: FilterOperator.Between,
    });
    expect(between.nativeElement.querySelectorAll('input[type="date"]').length).toBe(2);

    const after = setup({
      ...createEmptyFilterRow(),
      fieldPath: 'urn:dct:created',
      operator: FilterOperator.After,
    });
    expect(after.nativeElement.querySelectorAll('input[type="date"]').length).toBe(1);
  });

  it('renders a ui-dropdown (not a plain input) for a suggestible text field', () => {
    const fixture = setup({
      ...createEmptyFilterRow(),
      fieldPath: 'urn:dct:title',
      operator: FilterOperator.Contains,
    });

    const dropdown = fixture.nativeElement.querySelector('ui-dropdown');
    expect(dropdown).toBeTruthy();
    expect(dropdown.querySelector('input').type).toBe('text');
  });

  it('requests value suggestions as soon as an eligible field is selected, before typing anything', async () => {
    const fixture = setup(createEmptyFilterRow());

    const select = fixture.nativeElement.querySelector('.filter-row__field') as HTMLSelectElement;
    select.value = 'urn:dct:title';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    // The dropdown only renders once an operator is chosen too - picking one here doesn't
    // retrigger the request, which already fired on field selection.
    const operatorSelect = fixture.nativeElement.querySelector(
      '.filter-row__operator',
    ) as HTMLSelectElement;
    operatorSelect.value = FilterOperator.Contains;
    operatorSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(suggest).not.toHaveBeenCalled();
    await waitOutDebounce();
    expect(suggest).toHaveBeenCalledWith('urn:dct:title', '');
    fixture.detectChanges();

    // The dropdown's own list only opens once its input is focused. Its rendering/keyboard/click
    // behavior is `Dropdown`'s own test suite's job, not this one's.
    const input = fixture.nativeElement.querySelector('ui-dropdown input') as HTMLInputElement;
    input.dispatchEvent(new Event('focus'));
    fixture.detectChanges();

    const items = Array.from(fixture.nativeElement.querySelectorAll('li')) as HTMLLIElement[];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Existing Title']);
  });

  it('does not request suggestions when the newly selected field is not suggestible', async () => {
    const fixture = setup(createEmptyFilterRow());

    const select = fixture.nativeElement.querySelector('.filter-row__field') as HTMLSelectElement;
    select.value = 'urn:example:active';
    select.dispatchEvent(new Event('change'));

    await waitOutDebounce();
    expect(suggest).not.toHaveBeenCalled();
  });

  it("forwards the dropdown's valueChange into a changed patch and requests suggestions for it", async () => {
    const fixture = setup({
      ...createEmptyFilterRow(),
      fieldPath: 'urn:dct:title',
      operator: FilterOperator.Contains,
    });
    let emitted: Partial<FilterRowModel> | undefined;
    fixture.componentInstance.changed.subscribe((patch) => (emitted = patch));

    const input = fixture.nativeElement.querySelector('ui-dropdown input') as HTMLInputElement;
    input.value = 'report';
    input.dispatchEvent(new Event('input'));

    expect(emitted).toEqual({ value: 'report' });
    expect(suggest).not.toHaveBeenCalled();

    await waitOutDebounce();
    expect(suggest).toHaveBeenCalledWith('urn:dct:title', 'report');
  });
});
