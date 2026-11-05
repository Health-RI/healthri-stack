import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { XSD, fakeSource, fieldOf } from '../../testing/fields';
import type { FacetValueSource } from '../facet-value-source';
import { RangeFacet, type RangeEnds } from './range-facet';

const ISSUED = fieldOf('http://purl.org/dc/terms/issued', {
  name: 'Release date',
  datatype: `${XSD}date`,
});
const RECORDS = fieldOf('urn:records', { name: 'Number of records', datatype: `${XSD}integer` });

describe('RangeFacet', () => {
  let fixture: ComponentFixture<RangeFacet>;
  let element: HTMLElement;
  let emitted: RangeEnds[];

  async function render(
    field = ISSUED,
    range: RangeEnds = { from: '', to: '' },
    source: FacetValueSource = fakeSource(),
  ): Promise<void> {
    fixture = TestBed.createComponent(RangeFacet);
    fixture.componentRef.setInput('field', field);
    fixture.componentRef.setInput('range', range);
    fixture.componentRef.setInput('source', source);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    element = fixture.nativeElement as HTMLElement;
    emitted = [];
    fixture.componentInstance.changed.subscribe((ends) => emitted.push(ends));
  }

  const ends = (): HTMLInputElement[] =>
    Array.from(element.querySelectorAll<HTMLInputElement>('.range-facet__end input'));
  const sliders = (): HTMLInputElement[] =>
    Array.from(element.querySelectorAll<HTMLInputElement>('input[type=range]'));

  function enter(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [RangeFacet] }).compileComponents();
  });

  it('filters a date field by two dates, emitting each change once made', async () => {
    const source = fakeSource();
    await render(ISSUED, { from: '', to: '' }, source);

    expect(ends().map((input) => input.type)).toEqual(['date', 'date']);
    expect(sliders()).toEqual([]);
    expect(source.bounds).not.toHaveBeenCalled();

    enter(ends()[0], '2024-01-01');

    expect(emitted).toEqual([{ from: '2024-01-01', to: '' }]);
  });

  it('keeps an edit in progress when the owner hands over an equal range as a new object', async () => {
    await render(RECORDS, { from: '', to: '' });
    const [from] = ends();

    from.value = '1000';
    from.dispatchEvent(new Event('input'));
    fixture.componentRef.setInput('range', { from: '', to: '' });
    fixture.detectChanges();
    from.dispatchEvent(new Event('blur'));

    expect(emitted).toEqual([{ from: '1000', to: '' }]);
  });

  it('commits when the input is left, even with no change event', async () => {
    await render(ISSUED);
    const [from] = ends();

    from.value = '2024-01-01';
    from.dispatchEvent(new Event('input'));
    from.dispatchEvent(new Event('blur'));
    from.dispatchEvent(new Event('change'));

    expect(emitted).toEqual([{ from: '2024-01-01', to: '' }]);
  });

  it('does not emit a change that changes nothing', async () => {
    await render(ISSUED, { from: '2024-01-01', to: '' });

    enter(ends()[0], '2024-01-01');

    expect(emitted).toEqual([]);
  });

  it('clears both ends', async () => {
    await render(ISSUED, { from: '2024-01-01', to: '2024-12-31' });

    (element.querySelector('.range-facet__clear') as HTMLButtonElement).click();

    expect(emitted).toEqual([{ from: '', to: '' }]);
  });

  it("puts a number field's slider between the field's own bounds", async () => {
    const source = fakeSource(undefined, { min: 16, max: 72359 });
    await render(RECORDS, { from: '100', to: '' }, source);

    expect(source.bounds).toHaveBeenCalledWith(RECORDS);
    const [low, high] = sliders();
    expect([low.min, low.max, low.value]).toEqual(['16', '72359', '100']);
    expect(high.value).toBe('72359');
    expect(ends().map((input) => input.type)).toEqual(['number', 'number']);
  });

  it('leaves an end open when its thumb is moved to the end of the slider', async () => {
    await render(
      RECORDS,
      { from: '100', to: '500' },
      fakeSource(undefined, { min: 16, max: 1000 }),
    );

    const [low, high] = sliders();
    enter(low, '16');
    expect(emitted.at(-1)).toEqual({ from: '', to: '500' });

    enter(high, '50');
    expect(emitted.at(-1)).toEqual({ from: '', to: '50' });
  });

  it('keeps one thumb from passing the other', async () => {
    await render(
      RECORDS,
      { from: '100', to: '500' },
      fakeSource(undefined, { min: 16, max: 1000 }),
    );

    enter(sliders()[0], '800');

    expect(emitted).toEqual([{ from: '500', to: '500' }]);
  });

  it('shows no slider for a field with no numbers, only the inputs', async () => {
    await render(RECORDS, { from: '', to: '' }, fakeSource(undefined, null));

    expect(sliders()).toEqual([]);
    enter(ends()[1], '10');
    expect(emitted).toEqual([{ from: '', to: '10' }]);
  });
});
