import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { XSD, fakeSource, fieldOf } from '../../testing/fields';
import type { FacetValueSource } from '../facet-value-source';
import { ValuesFacet } from './values-facet';

const THEME = fieldOf('http://www.w3.org/ns/dcat#theme', { name: 'Theme', nodeKind: 'IRI' });

describe('ValuesFacet', () => {
  let fixture: ComponentFixture<ValuesFacet>;
  let element: HTMLElement;

  function render(
    field = THEME,
    selected: string[] = [],
    source: FacetValueSource = fakeSource(),
  ): void {
    fixture = TestBed.createComponent(ValuesFacet);
    fixture.componentRef.setInput('field', field);
    fixture.componentRef.setInput('selected', selected);
    fixture.componentRef.setInput('source', source);
    fixture.detectChanges();
    element = fixture.nativeElement as HTMLElement;
  }

  const toggle = (): HTMLButtonElement =>
    element.querySelector('.values-facet__toggle') as HTMLButtonElement;
  const optionTexts = (): string[] =>
    Array.from(element.querySelectorAll('.values-facet__option-text'), (node) =>
      (node.textContent ?? '').trim(),
    );

  async function open(): Promise<void> {
    toggle().click();
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ValuesFacet] }).compileComponents();
  });

  it('asks for nothing until it is opened, then lists the values that exist', async () => {
    const source = fakeSource({ values: ['urn:a', 'urn:b'], complete: true });
    render(THEME, [], source);

    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(source.values).not.toHaveBeenCalled();

    await open();

    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(source.values).toHaveBeenCalledWith(THEME, '');
    expect(optionTexts()).toEqual(['urn:a', 'urn:b']);
  });

  it('emits the value a checkbox toggles', async () => {
    render(THEME, [], fakeSource({ values: ['urn:a'], complete: true }));
    await open();
    const emitted: string[] = [];
    fixture.componentInstance.toggled.subscribe((value) => emitted.push(value));

    (element.querySelector('input[type=checkbox]') as HTMLInputElement).click();

    expect(emitted).toEqual(['urn:a']);
  });

  it('shows picked values as chips that remove them, even while closed', () => {
    render(THEME, ['urn:a']);
    const emitted: string[] = [];
    fixture.componentInstance.toggled.subscribe((value) => emitted.push(value));

    const remove = element.querySelector('.values-facet__chip-remove') as HTMLButtonElement | null;
    expect(remove?.getAttribute('aria-label')).toBe('Remove urn:a');

    remove?.click();

    expect(emitted).toEqual(['urn:a']);
  });

  it('lists a picked value first and checked when the values found lack it', async () => {
    render(THEME, ['urn:z'], fakeSource({ values: ['urn:a'], complete: true }));
    await open();

    expect(optionTexts()).toEqual(['urn:z', 'urn:a']);
    const boxes = element.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect(Array.from(boxes, (box) => box.checked)).toEqual([true, false]);
  });

  it("offers a schema's allowed values without asking the source", async () => {
    const source = fakeSource();
    render(fieldOf('urn:status', { name: 'Status', in: ['draft', 'final'] }), [], source);
    await open();

    expect(source.values).not.toHaveBeenCalled();
    expect(optionTexts()).toEqual(['draft', 'final']);
    expect(element.querySelector('.values-facet__find')).toBeNull();
  });

  it('offers a boolean as yes and no', async () => {
    render(fieldOf('urn:open', { datatype: `${XSD}boolean` }), ['true']);
    await open();

    expect(optionTexts()).toEqual(['Yes', 'No']);
    expect(element.querySelector('.values-facet__chip-text')?.textContent?.trim()).toBe('Yes');
  });

  it('narrows the values as the user types, after a pause', async () => {
    jest.useFakeTimers();
    try {
      const source = fakeSource({ values: ['urn:a'], complete: true });
      render(THEME, [], source);
      await open();
      const find = element.querySelector('.values-facet__find') as HTMLInputElement;

      find.value = 'can';
      find.dispatchEvent(new Event('input'));
      jest.advanceTimersByTime(300);
      fixture.detectChanges();
      await Promise.resolve();
      fixture.detectChanges();

      expect(source.values).toHaveBeenLastCalledWith(THEME, 'can');
    } finally {
      jest.useRealTimers();
    }
  });

  it('says when there are more values than it shows', async () => {
    render(THEME, [], fakeSource({ values: ['urn:a'], complete: false }));
    await open();

    expect(element.textContent).toContain('There are more values; type to find others.');
  });
});
