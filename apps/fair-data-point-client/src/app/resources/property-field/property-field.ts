import { Component, computed, input, model } from '@angular/core';
import type { PropertyShape } from '@health-ri/shacl-form';
import { deriveWidget, isMultiple } from '@health-ri/shacl-form';

/**
 * One SHACL property, rendered as the widget `deriveWidget` picks for it — a single generic
 * component, not one per widget key, matching `fairdata-form`'s own design choice (see
 * `@health-ri/shacl-form`'s README). `values` always holds one entry per current value, even for a
 * single-valued (`!multiple`) property, so cardinality stays an orthogonal concern handled here
 * rather than needing a second, parallel code path for "one value" versus "many".
 */
@Component({
  selector: 'fdp-property-field',
  templateUrl: './property-field.html',
  styleUrl: './property-field.scss',
})
export class PropertyField {
  readonly shape = input.required<PropertyShape>();
  readonly values = model.required<string[]>();

  protected readonly widget = computed(() => deriveWidget(this.shape()));
  protected readonly multiple = computed(() => isMultiple(this.shape()));
  protected readonly options = computed(() => this.shape().in ?? []);

  protected onValueChange(index: number, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)
      .value;
    const next = this.values().slice();
    // eslint-disable-next-line security/detect-object-injection -- index is the template's own `$index` from a `@for` over this same array, never user input.
    next[index] = value;
    this.values.set(next);
  }

  protected addRow(): void {
    this.values.set([...this.values(), '']);
  }

  protected removeRow(index: number): void {
    const next = this.values().slice();
    next.splice(index, 1);
    // Always at least one row, even for a multiple field with zero values left - an empty
    // string in that row is filtered out again by `valuesToRdf` on submit.
    this.values.set(next.length > 0 ? next : ['']);
  }
}
