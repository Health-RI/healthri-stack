import { Component, computed, input, output } from '@angular/core';
import { RadioGroup, type RadioOption } from '@health-ri/ui';
import { NO, YES } from '../requests/choices';

const YES_VALUE = 'yes';
const NO_VALUE = 'no';

/** A yes/no question, over `RadioGroup`: a boolean in, a boolean out. */
@Component({
  selector: 'dr-yes-no-field',
  imports: [RadioGroup],
  templateUrl: './yes-no-field.html',
})
export class YesNoField {
  readonly legend = input.required<string>();
  /** `null` while unanswered. */
  readonly value = input<boolean | null>(null);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly required = input(false);

  readonly valueChange = output<boolean>();

  protected readonly options: readonly RadioOption[] = [
    { value: YES_VALUE, label: YES },
    { value: NO_VALUE, label: NO },
  ];

  protected readonly selected = computed(() => {
    const value = this.value();
    if (value === null) {
      return null;
    }
    return value ? YES_VALUE : NO_VALUE;
  });

  protected onChange(value: string): void {
    this.valueChange.emit(value === YES_VALUE);
  }
}
