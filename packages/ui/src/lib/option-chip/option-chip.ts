import { Component, computed, input, output } from '@angular/core';
import type { PickerOption } from '../option-picker/picker-option';

/** The words a chip shows or announces; the app's to word. */
export interface OptionChipLabels {
  /** Said before the value on its remove button, e.g. "Remove" gives "Remove Netherlands". */
  readonly remove: string;
  /** The source tag of a typed IRI, e.g. "IRI". */
  readonly iri: string;
  /** Read after a withdrawn value, e.g. "withdrawn"; its icon and strike-through are visual only. */
  readonly deprecated: string;
}

/**
 * One chosen option as a chip: its label, the vocabulary it came from (only when the option has a
 * `group`, i.e. the field has several), a withdrawn marker and a remove button. Ported from
 * fairdata-form's `_option_chip.html` with the tag-chip look of `_tag-input.scss`.
 *
 * A vocabulary value is never edited: changing it is remove and pick again. A typed IRI (`free`)
 * is open text, so its label is a button that asks to edit it (`edit`); the picker then puts it
 * back in its input and shows the chip as `editing`. An `error` (a message the consumer's
 * validation gave for this value) shows under the label.
 */
@Component({
  selector: 'ui-option-chip',
  templateUrl: './option-chip.html',
  styleUrl: './option-chip.scss',
})
export class OptionChip {
  readonly option = input.required<PickerOption>();
  readonly labels = input.required<OptionChipLabels>();
  /** Off for a read-only or disabled field: no remove button, a typed IRI is not editable. */
  readonly removable = input(true);
  /** A typed IRI whose text is back in the picker's input. */
  readonly editing = input(false);
  readonly error = input<string | null>(null);

  readonly remove = output();
  readonly edit = output();

  /** The source tag: "IRI" for a typed IRI, else the option's vocabulary, if it names one. */
  protected readonly source = computed(() =>
    this.option().free ? this.labels().iri : (this.option().group ?? ''),
  );

  /** The native tooltip: the label, its description, and the IRI on a line of its own. */
  protected readonly title = computed(() => {
    const { label, description, key } = this.option();
    return `${description ? `${label} (${description})` : label}\n${key}`;
  });

  protected readonly removeLabel = computed(() => {
    const parts = [this.option().label, this.source()].filter((part) => part !== '');
    return `${this.labels().remove} ${parts.join(', ')}`;
  });
}
