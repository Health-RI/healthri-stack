import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { PropertyShape } from '@health-ri/shacl-form';
import type { FilterField, FilterRow as FilterRowModel } from '@health-ri/search-builder';
import { FilterOperator, createEmptyFilterRow } from '@health-ri/search-builder';
import { environment } from '../../../../environments/environment';
import { FilterRow } from './filter-row';

const XSD_STRING = 'http://www.w3.org/2001/XMLSchema#string';
const resourcesUrl = `${environment.apiBaseUrl}/api/resources`;
const searchUrl = `${environment.apiBaseUrl}/api/search/sparql`;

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

const resourceFixture = {
  id: '22222222-2222-2222-2222-222222222222',
  owner_subject: 'alice',
  state: 'published',
  created_at: '2026-01-01T00:00:00Z',
  schema_links: [],
};

describe('FilterRow', () => {
  let httpMock: HttpTestingController;
  let resourcesFlushed = false;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FilterRow],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    resourcesFlushed = false;
  });

  afterEach(() => {
    httpMock.verify();
  });

  /**
   * Creates a `FilterRow`, and — the first time within a test — flushes the initial unscoped
   * `/api/resources` fetch `SearchBuilderService.results` always kicks off on first read
   * (`SearchBuilderService` is a TestBed-scoped singleton, so this only ever needs doing once per
   * test even across multiple `setup()` calls). Also wires `changed` back into the `row` input
   * the same way `search-builder.html`'s real `(changed)="service.updateRow(row.id, $event)"`
   * binding does — without this, `row()` never reflects a field/operator/value change made
   * through the DOM, which the debounced suggestion lookup (`selectedField()`) depends on.
   */
  function setup(
    row: FilterRowModel,
    fields: FilterField[] = [titleField, activeField, createdField],
    resources: (typeof resourceFixture)[] = [],
  ) {
    const fixture = TestBed.createComponent(FilterRow);
    let currentRow = row;
    fixture.componentRef.setInput('row', currentRow);
    fixture.componentRef.setInput('fields', fields);
    fixture.componentInstance.changed.subscribe((patch) => {
      currentRow = { ...currentRow, ...patch };
      fixture.componentRef.setInput('row', currentRow);
    });
    fixture.detectChanges();
    if (!resourcesFlushed) {
      httpMock.expectOne((request) => request.url === resourcesUrl).flush(resources);
      resourcesFlushed = true;
    }
    return fixture;
  }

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

  it('requests value suggestions as soon as an eligible field is selected, before typing anything', async () => {
    const fixture = setup(createEmptyFilterRow(), [titleField, activeField, createdField], [resourceFixture]);

    const select = fixture.nativeElement.querySelector('.filter-row__field') as HTMLSelectElement;
    select.value = 'urn:dct:title';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    // The value input (and its datalist) only render once an operator is chosen too - picking
    // one here doesn't retrigger the suggestion request, which already fired on field selection.
    const operatorSelect = fixture.nativeElement.querySelector('.filter-row__operator') as HTMLSelectElement;
    operatorSelect.value = FilterOperator.Contains;
    operatorSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    httpMock.expectNone(searchUrl);
    await new Promise((resolve) => setTimeout(resolve, 350));

    const request = httpMock.expectOne(
      (candidate) => candidate.url === searchUrl && candidate.params.get('query')?.includes('FILTER') === false,
    );
    request.flush(
      JSON.stringify({
        head: { vars: ['value'] },
        results: { bindings: [{ value: { type: 'literal', value: 'Existing Title' } }] },
      }),
    );
    await Promise.resolve();
    fixture.detectChanges();

    // The list itself only opens once the value input is focused - the fetch above already ran
    // in the background so it's ready by then, which is the whole point of this test.
    const valueInput = fixture.nativeElement.querySelector('.filter-row__value') as HTMLInputElement;
    valueInput.dispatchEvent(new Event('focus'));
    fixture.detectChanges();

    const suggestions = Array.from(
      fixture.nativeElement.querySelectorAll('.filter-row__suggestions li'),
    ) as HTMLLIElement[];
    expect(suggestions.map((item) => item.textContent?.trim())).toEqual(['Existing Title']);
  });

  it('does not request suggestions when the newly selected field is not suggestible', async () => {
    const fixture = setup(createEmptyFilterRow(), [titleField, activeField, createdField], [resourceFixture]);

    const select = fixture.nativeElement.querySelector('.filter-row__field') as HTMLSelectElement;
    select.value = 'urn:example:active';
    select.dispatchEvent(new Event('change'));

    await new Promise((resolve) => setTimeout(resolve, 350));
    httpMock.expectNone(searchUrl);
    fixture.detectChanges();
  });

  it('emits the typed value and, once debounced, requests and renders value suggestions', async () => {
    const fixture = setup(
      { ...createEmptyFilterRow(), fieldPath: 'urn:dct:title', operator: FilterOperator.Contains },
      [titleField, activeField, createdField],
      [resourceFixture],
    );
    let emitted: Partial<FilterRowModel> | undefined;
    fixture.componentInstance.changed.subscribe((patch) => (emitted = patch));

    const input = fixture.nativeElement.querySelector('.filter-row__value') as HTMLInputElement;
    input.value = 'report';
    input.dispatchEvent(new Event('input'));

    expect(emitted).toEqual({ value: 'report' });
    httpMock.expectNone(searchUrl);

    // Real timers, not `jest.useFakeTimers()`: this app is zoneless, and advancing fake timers
    // alone didn't reliably drive RxJS's `debounceTime` scheduler through to the HTTP call in
    // that setup — waiting out the real 300ms debounce is simpler and just as fast in practice.
    await new Promise((resolve) => setTimeout(resolve, 350));

    const request = httpMock.expectOne(
      (candidate) =>
        candidate.url === searchUrl && candidate.params.get('query')?.includes('report') === true,
    );
    request.flush(
      JSON.stringify({
        head: { vars: ['value'] },
        results: { bindings: [{ value: { type: 'literal', value: 'Annual report' } }] },
      }),
    );
    fixture.detectChanges();

    const suggestions = Array.from(
      fixture.nativeElement.querySelectorAll('.filter-row__suggestions li'),
    ) as HTMLLIElement[];
    expect(suggestions.map((item) => item.textContent?.trim())).toEqual(['Annual report']);
  });

  it('fills the value and closes the list when a suggestion is clicked', async () => {
    const fixture = setup(
      { ...createEmptyFilterRow(), fieldPath: 'urn:dct:title', operator: FilterOperator.Contains },
      [titleField, activeField, createdField],
      [resourceFixture],
    );
    let emitted: Partial<FilterRowModel> | undefined;
    fixture.componentInstance.changed.subscribe((patch) => (emitted = patch));

    const input = fixture.nativeElement.querySelector('.filter-row__value') as HTMLInputElement;
    input.value = 'ann';
    input.dispatchEvent(new Event('input'));

    await new Promise((resolve) => setTimeout(resolve, 350));
    const request = httpMock.expectOne(
      (candidate) => candidate.url === searchUrl && candidate.params.get('query')?.includes('ann') === true,
    );
    request.flush(
      JSON.stringify({
        head: { vars: ['value'] },
        results: { bindings: [{ value: { type: 'literal', value: 'Annual report' } }] },
      }),
    );
    fixture.detectChanges();

    const suggestion = fixture.nativeElement.querySelector('.filter-row__suggestions li') as HTMLLIElement;
    suggestion.dispatchEvent(new Event('click'));
    fixture.detectChanges();

    expect(emitted).toEqual({ value: 'Annual report' });
    expect(fixture.nativeElement.querySelectorAll('.filter-row__suggestions').length).toBe(0);
  });
});
