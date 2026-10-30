import { Component, inject, input, output } from '@angular/core';
import { FormField, FormFieldControl, TextField } from '@health-ri/ui';
import { RequestFormService } from '../requests/request-form.service';

export type TextQuestionType = 'text' | 'email' | 'tel' | 'date';

/** How many lines a multi-line answer shows before it scrolls. */
const MULTILINE_ROWS = 4;

/**
 * One free-text question: its label, hint and error message around a single-line or multi-line
 * control. Emits the text as typed, or `null` once it is emptied.
 */
@Component({
  selector: 'dr-text-question',
  imports: [FormField, FormFieldControl, TextField],
  templateUrl: './text-question.html',
})
export class TextQuestion {
  readonly label = input.required<string>();
  readonly value = input<string | null>(null);
  readonly hint = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly required = input(false);
  readonly multiline = input(false);
  readonly type = input<TextQuestionType>('text');

  readonly valueChange = output<string | null>();

  protected readonly rows = MULTILINE_ROWS;
  private readonly forms = inject(RequestFormService);

  protected onInput(event: Event): void {
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.valueChange.emit(this.forms.blankToNull(field.value));
  }
}
