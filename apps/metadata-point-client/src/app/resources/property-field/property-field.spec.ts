import { TestBed } from '@angular/core/testing';
import type { PropertyShape } from '@health-ri/shacl-form';
import { PropertyField } from './property-field';

function shapeOf(overrides: Partial<PropertyShape>): PropertyShape {
  return {
    path: 'http://purl.org/dc/terms/title',
    name: 'Title',
    datatype: 'http://www.w3.org/2001/XMLSchema#string',
    nodeKind: null,
    in: null,
    minCount: null,
    maxCount: 1,
    order: null,
    editor: null,
    ...overrides,
  };
}

describe('PropertyField', () => {
  it('renders a single text input for a single-valued text property', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({}));
    fixture.componentRef.setInput('values', ['Existing title']);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Title');
    const input = compiled.querySelector('input[type="text"]') as HTMLInputElement;
    expect(input.value).toBe('Existing title');
    expect(compiled.querySelector('button')).toBeNull();
  });

  it('updates the values model on input', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({}));
    fixture.componentRef.setInput('values', ['']);
    fixture.detectChanges();

    const input = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="text"]',
    ) as HTMLInputElement;
    input.value = 'New title';
    input.dispatchEvent(new Event('input'));

    expect(fixture.componentInstance.values()).toEqual(['New title']);
  });

  it('renders add/remove controls and a row per value for a multiple property', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({ maxCount: null }));
    fixture.componentRef.setInput('values', ['a', 'b']);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelectorAll('.property-field__row')).toHaveLength(2);
    expect(compiled.textContent).toContain('Add another');

    // The first "Remove" button belongs to the first row ('a').
    (compiled.querySelector('button') as HTMLButtonElement).click();
    expect(fixture.componentInstance.values()).toEqual(['b']);
  });

  it('renders a select with the sh:in options', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput(
      'shape',
      shapeOf({ datatype: null, in: ['public', 'restricted'] }),
    );
    fixture.componentRef.setInput('values', ['public']);
    fixture.detectChanges();

    const select = (fixture.nativeElement as HTMLElement).querySelector('select');
    expect(select).not.toBeNull();
    expect(select?.querySelectorAll('option')).toHaveLength(3); // blank + 2 options
  });

  it('renders a tri-state select for a boolean property', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput(
      'shape',
      shapeOf({ datatype: 'http://www.w3.org/2001/XMLSchema#boolean' }),
    );
    fixture.componentRef.setInput('values', ['']);
    fixture.detectChanges();

    const select = (fixture.nativeElement as HTMLElement).querySelector('select');
    expect(select?.querySelectorAll('option')).toHaveLength(3); // —, Yes, No
  });

  it('renders no inline errors and no invalid styling when violations is empty', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({}));
    fixture.componentRef.setInput('values', ['']);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.property-field--invalid')).toBeNull();
    expect(compiled.querySelector('.property-field__errors')).toBeNull();
  });

  it('renders each violation inline and marks itself invalid', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({}));
    fixture.componentRef.setInput('values', ['']);
    fixture.componentRef.setInput('violations', [
      { focus_node: 'urn:x', result_path: 'http://purl.org/dc/terms/title', message: 'too long' },
    ]);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.property-field--invalid')).not.toBeNull();
    const errors = compiled.querySelectorAll('.property-field__errors li');
    expect(errors).toHaveLength(1);
    expect(errors[0].textContent).toContain('too long');
  });

  it('focusAndScrollIntoView focuses its first control without throwing despite jsdom lacking scrollIntoView', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({}));
    fixture.componentRef.setInput('values', ['']);
    fixture.detectChanges();

    const input = (fixture.nativeElement as HTMLElement).querySelector(
      'input[type="text"]',
    ) as HTMLInputElement;
    const focusSpy = jest.spyOn(input, 'focus');

    expect(() => fixture.componentInstance.focusAndScrollIntoView()).not.toThrow();
    expect(focusSpy).toHaveBeenCalled();
  });

  it('lists a nested record instead of an empty box when the field is single-valued', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({ name: 'Publisher' }));
    fixture.componentRef.setInput('values', ['']);
    fixture.componentRef.setInput('linked', ['Health-RI']);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.property-field__linked')?.textContent).toContain('Health-RI');
    expect(compiled.textContent).toContain('Kept as it is when you save');
    expect(compiled.querySelector('input')).toBeNull();
  });

  it('keeps the inputs for a multi-valued field, so more values can be added', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({ name: 'Contact', maxCount: null }));
    fixture.componentRef.setInput('values', ['']);
    fixture.componentRef.setInput('linked', ['Data Office']);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.property-field__linked')?.textContent).toContain('Data Office');
    expect(compiled.querySelector('input')).not.toBeNull();
  });

  it('marks a required field, and ties a field with problems to its error text', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({ minCount: 1 }));
    fixture.componentRef.setInput('values', ['']);
    fixture.componentRef.setInput('violations', [
      { focus_node: 'urn:x', result_path: 'urn:p', message: 'Title is required: add a value.' },
    ]);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const input = compiled.querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const errors = compiled.querySelector('.property-field__errors');
    expect(errors?.id).toBeTruthy();
    expect(input.getAttribute('aria-describedby')).toBe(errors?.id);
  });

  it('does not mark an optional, problem-free field', () => {
    const fixture = TestBed.createComponent(PropertyField);
    fixture.componentRef.setInput('shape', shapeOf({ minCount: null }));
    fixture.componentRef.setInput('values', ['']);
    fixture.detectChanges();

    const input = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
    expect(input.getAttribute('aria-required')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });
});
