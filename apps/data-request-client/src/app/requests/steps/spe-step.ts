import { Component, input, output } from '@angular/core';
import type { SpeSection } from '../../core/request.model';
import { TextQuestion } from '../../shared/text-question';
import type { StepErrors } from '../section.model';
import { YesNoField } from '../../shared/yes-no-field';
import { SPE_QUESTIONS } from '../questions';

/** Step 4: the secure processing environment (SPE) the data will be analysed in. */
@Component({
  selector: 'dr-spe-step',
  imports: [TextQuestion, YesNoField],
  templateUrl: './spe-step.html',
})
export class SpeStep {
  readonly value = input.required<SpeSection>();
  /** Messages by field within this section. */
  readonly errors = input<StepErrors>({});
  /**
   * What the person just changed, as a patch. Not the whole section: building that here from
   * `value()` would use whatever the input held at the last render, so two edits in quick
   * succession (browser autofill fills several fields in one go) would overwrite each other. The
   * parent applies each patch to its latest draft instead.
   */
  readonly changed = output<Partial<SpeSection>>();

  protected readonly questions = SPE_QUESTIONS;

  protected change(patch: Partial<SpeSection>): void {
    this.changed.emit(patch);
  }
}
