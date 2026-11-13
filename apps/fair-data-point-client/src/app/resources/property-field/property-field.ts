import { Component, ElementRef, computed, inject, input, model } from '@angular/core';
import type { PropertyShape } from '@health-ri/shacl-form';
import { deriveWidget, isMultiple, isRequired } from '@health-ri/shacl-form';
import { Button, Select, TextField } from '@health-ri/ui';
import type { ResourceViolation } from '../validation-report.model';

/**
 * One SHACL property, rendered as the widget `deriveWidget` picks for it — a single generic
 * component, not one per widget key, matching `fairdata-form`'s own design choice (see
 * `@health-ri/shacl-form`'s README). `values` always holds one entry per current value, even for a
 * single-valued (`!multiple`) property, so cardinality stays an orthogonal concern handled here
 * rather than needing a second, parallel code path for "one value" versus "many".
 */
/** Makes each field's error list addressable, so its controls can point at it. */
let nextFieldId = 0;

@Component({
  selector: 'fdp-property-field',
  imports: [Button, Select, TextField],
  templateUrl: './property-field.html',
  styleUrl: './property-field.scss',
})
export class PropertyField {
  readonly shape = input.required<PropertyShape>();
  readonly values = model.required<string[]>();
  /** This field's own slice of the current `ValidationReport`'s violations — `resource-editor`
   * groups the flat report by `result_path` so each field only ever sees the ones about it. */
  readonly violations = input<readonly ResourceViolation[]>([]);
  /**
   * Nested records this property already holds (a publisher, a contact point), by name. The form
   * cannot edit them, but saving keeps them, so they are listed instead of the field looking empty.
   */
  readonly linked = input<readonly string[]>([]);

  private readonly elementRef: ElementRef<HTMLElement> = inject(ElementRef);

  protected readonly errorsId = `property-field-errors-${String(++nextFieldId)}`;
  protected readonly required = computed(() => isRequired(this.shape()));
  protected readonly widget = computed(() => deriveWidget(this.shape()));
  protected readonly multiple = computed(() => isMultiple(this.shape()));
  protected readonly options = computed(() => this.shape().in ?? []);
  protected readonly hasViolations = computed(() => this.violations().length > 0);
  /** A single-valued field already holding a nested record has nothing left to type. */
  protected readonly showInputs = computed(() => this.multiple() || this.linked().length === 0);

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

  /**
   * Called from `resource-editor`'s error sidebar when this field's own violation is clicked -
   * scrolls this field into view and moves focus to its first control, so the user lands
   * exactly where the problem is instead of just being told about it.
   */
  focusAndScrollIntoView(): void {
    const host = this.elementRef.nativeElement;
    // jsdom (this app's Jest environment) has no `scrollIntoView` implementation at all -
    // confirmed directly, unlike `reportValidity`/`checkValidity` (see the `angular-keycloak-app`
    // skill's note on that) which jsdom *does* implement. Guard so a spec calling this doesn't
    // throw; every real browser (Playwright's Chromium included) always has it.
    host.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    host.querySelector<HTMLElement>('input, select, textarea')?.focus();
  }
}
