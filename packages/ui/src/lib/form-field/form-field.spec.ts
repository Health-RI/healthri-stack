import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TextField } from '../text-field/text-field';
import { FormField } from './form-field';
import { FormFieldControl } from './form-field-control';

@Component({
  imports: [FormField, FormFieldControl, TextField],
  templateUrl: './form-field.spec.host.html',
})
class TestHost {
  readonly hint = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly required = signal(false);
}

describe('FormField', () => {
  function setup() {
    const fixture = TestBed.createComponent(TestHost);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    const label = fixture.nativeElement.querySelector('label') as HTMLLabelElement;
    return { fixture, input, label };
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
  });

  it('points the label at the control through a generated id', () => {
    const { input, label } = setup();
    expect(input.id).not.toBe('');
    expect(label.htmlFor).toBe(input.id);
    expect(label.textContent).toContain('Title');
  });

  it('sets no ARIA attributes while there is nothing to describe', () => {
    const { input } = setup();
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-required')).toBe(false);
  });

  it('describes the control by its hint and marks it required', () => {
    const { fixture, input } = setup();
    fixture.componentInstance.hint.set('Shown on the request overview.');
    fixture.componentInstance.required.set(true);
    fixture.detectChanges();

    const hint = fixture.nativeElement.querySelector('.field-hint') as HTMLElement;
    expect(hint.textContent).toBe('Shown on the request overview.');
    expect(input.getAttribute('aria-describedby')).toBe(hint.id);
    expect(input.getAttribute('aria-required')).toBe('true');
  });

  it('shows the error as an alert, marks the control invalid and lists hint then error', () => {
    const { fixture, input } = setup();
    fixture.componentInstance.hint.set('A hint');
    fixture.componentInstance.error.set('This field is required.');
    fixture.detectChanges();

    const hint = fixture.nativeElement.querySelector('.field-hint') as HTMLElement;
    const error = fixture.nativeElement.querySelector('.field-error') as HTMLElement;
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.textContent).toBe('This field is required.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(`${hint.id} ${error.id}`);
  });

  it('drops the error and the invalid mark once the error clears', () => {
    const { fixture, input } = setup();
    fixture.componentInstance.error.set('Wrong');
    fixture.detectChanges();
    fixture.componentInstance.error.set(null);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.field-error')).toBeNull();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });
});
