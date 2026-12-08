import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, computed, inject, input, model } from '@angular/core';
import type { NestedEntry, NestedShape, PropertyShape } from '@health-ri/shacl-form';
import { emptyEntry, groupShapes, isMultiple } from '@health-ri/shacl-form';
import { Button, TextField } from '@health-ri/ui';
import { PropertyField } from '../property-field/property-field';
import type { ResourceViolation } from '../validation-report.model';

/** Makes each record's address field and the field's error list addressable. */
let nextNestedFieldId = 0;

/**
 * A property whose value is a record of its own (a publisher, a contact point): each record as a
 * small group of fields, built from the nested shape the schema describes it with, plus the
 * record's own web address where it may have one (an organisation's ROR id). One level deep: the
 * record's own fields are plain fields.
 */
@Component({
  selector: 'mdp-nested-field',
  imports: [Button, NgTemplateOutlet, PropertyField, TextField],
  templateUrl: './nested-field.html',
  styleUrl: './nested-field.scss',
})
export class NestedField {
  readonly shape = input.required<PropertyShape>();
  readonly nested = input.required<NestedShape>();
  readonly entries = model.required<readonly NestedEntry[]>();
  /** Violations about this property itself (its count, its records' kind), by `result_path`. */
  readonly violations = input<readonly ResourceViolation[]>([]);

  private readonly elementRef: ElementRef<HTMLElement> = inject(ElementRef);

  protected readonly id = `nested-field-${String(++nextNestedFieldId)}`;
  protected readonly label = computed(() => this.shape().name ?? this.shape().path);
  protected readonly multiple = computed(() => isMultiple(this.shape()));
  protected readonly hasViolations = computed(() => this.violations().length > 0);
  /**
   * The record's fields split as the form splits its own: what the schema asks for is shown, the
   * rest (and the record's own web address) is folded away under "More about this ...". A record
   * whose shape asks for nothing shows everything, or there would be nothing to fill in.
   */
  protected readonly groups = computed(() => groupShapes(this.nested().shapes));
  protected readonly foldOptional = computed(() => this.groups().required.length > 0);

  /** Whether a record already has something in a folded-away field, so it opens unfolded. */
  protected hasOptionalContent(entry: NestedEntry): boolean {
    return (
      (!this.addressRequired() && entry.iri.trim().length > 0) ||
      this.groups().optional.some((field) =>
        (entry.values[field.path] ?? []).some((value) => value.trim().length > 0),
      )
    );
  }

  /** A record may carry a web address unless the schema says it is always a blank node. */
  protected readonly canHaveAddress = computed(() => this.shape().nodeKind !== 'BlankNode');
  /**
   * The schema says the value is always a web address (`sh:nodeKind sh:IRI`, as Health-RI says of
   * a theme): the address is the record's main field, asked for first, and not folded away.
   */
  protected readonly addressRequired = computed(() => this.shape().nodeKind === 'IRI');

  /** At least one record is shown, so an empty property still offers its fields. */
  protected readonly rows = computed(() =>
    this.entries().length > 0 ? this.entries() : [emptyEntry()],
  );

  protected onAddressInput(index: number, event: Event): void {
    const iri = (event.target as HTMLInputElement).value;
    this.update(index, (entry) => ({ ...entry, iri }));
  }

  protected onFieldValuesChange(index: number, path: string, values: string[]): void {
    this.update(index, (entry) => ({ ...entry, values: { ...entry.values, [path]: values } }));
  }

  protected addRecord(): void {
    this.entries.set([...this.rows(), emptyEntry()]);
  }

  protected removeRecord(index: number): void {
    this.entries.set(this.rows().filter((_, position) => position !== index));
  }

  /** Called from the editor's issue list: scrolls here and focuses the first control. */
  focusAndScrollIntoView(): void {
    const host = this.elementRef.nativeElement;
    // jsdom has no `scrollIntoView`; every real browser does (see `PropertyField`).
    host.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    host.querySelector<HTMLElement>('input, select, textarea')?.focus();
  }

  private update(index: number, change: (entry: NestedEntry) => NestedEntry): void {
    this.entries.set(
      this.rows().map((entry, position) => (position === index ? change(entry) : entry)),
    );
  }
}
