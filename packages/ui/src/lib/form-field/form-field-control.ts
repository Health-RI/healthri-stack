import { Directive, inject } from '@angular/core';
import { FormField } from './form-field';

/**
 * Marks the one control inside a `<ui-form-field>` that the field's label, hint and error belong
 * to, and binds the attributes that connect them (see `FormField`). Combine it with `uiTextField`
 * or `uiSelect`; it adds no look of its own.
 */
@Directive({
  selector: 'input[uiFormFieldControl], textarea[uiFormFieldControl], select[uiFormFieldControl]',
  host: {
    '[id]': 'field.controlId',
    '[attr.aria-describedby]': 'field.describedBy()',
    '[attr.aria-invalid]': 'field.error() ? "true" : null',
    '[attr.aria-required]': 'field.required() ? "true" : null',
  },
})
export class FormFieldControl {
  protected readonly field = inject(FormField);
}
