import { Component, input, output } from '@angular/core';
import { Checkbox } from '@health-ri/ui';
import type { ConfirmationSection } from '../../core/request.model';
import { TextQuestion } from '../../shared/text-question';
import type { StepErrors } from '../section.model';
import { CONFIRMATION_QUESTIONS } from '../questions';

/** Step 5: the scientific quality of the project, the terms, and confirming it all. */
@Component({
  selector: 'dr-confirmation-step',
  imports: [Checkbox, TextQuestion],
  templateUrl: './confirmation-step.html',
})
export class ConfirmationStep {
  readonly value = input.required<ConfirmationSection>();
  /** Messages by field within this section. */
  readonly errors = input<StepErrors>({});
  /**
   * What the person just changed, as a patch. Not the whole section: building that here from
   * `value()` would use whatever the input held at the last render, so two edits in quick
   * succession (browser autofill fills several fields in one go) would overwrite each other. The
   * parent applies each patch to its latest draft instead.
   */
  readonly changed = output<Partial<ConfirmationSection>>();

  protected readonly questions = CONFIRMATION_QUESTIONS;

  protected change(patch: Partial<ConfirmationSection>): void {
    this.changed.emit(patch);
  }

  protected onTerms(event: Event): void {
    this.change({ terms_accepted: (event.target as HTMLInputElement).checked });
  }

  protected onInformationCorrect(event: Event): void {
    this.change({ information_correct: (event.target as HTMLInputElement).checked });
  }
}
