import { Component, input, output } from '@angular/core';
import type { ApprovalsSection } from '../../core/request.model';
import { TextQuestion } from '../../shared/text-question';
import type { StepErrors } from '../section.model';
import { YesNoField } from '../../shared/yes-no-field';
import { APPROVALS_QUESTIONS } from '../questions';

/** Step 3: approvals, plans and statements. */
@Component({
  selector: 'dr-approvals-step',
  imports: [TextQuestion, YesNoField],
  templateUrl: './approvals-step.html',
})
export class ApprovalsStep {
  readonly value = input.required<ApprovalsSection>();
  /** Messages by field within this section. */
  readonly errors = input<StepErrors>({});
  /**
   * What the person just changed, as a patch. Not the whole section: building that here from
   * `value()` would use whatever the input held at the last render, so two edits in quick
   * succession (browser autofill fills several fields in one go) would overwrite each other. The
   * parent applies each patch to its latest draft instead.
   */
  readonly changed = output<Partial<ApprovalsSection>>();

  protected readonly questions = APPROVALS_QUESTIONS;

  protected change(patch: Partial<ApprovalsSection>): void {
    this.changed.emit(patch);
  }
}
