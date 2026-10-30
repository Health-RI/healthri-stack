import { Component, input, output } from '@angular/core';
import { RadioGroup } from '@health-ri/ui';
import type { RequestorSection } from '../../core/request.model';
import { TextQuestion } from '../../shared/text-question';
import type { StepErrors } from '../section.model';
import { REQUESTER_KIND_OPTIONS, chosen } from '../choices';
import { REQUESTOR_QUESTIONS } from '../questions';

/** Step 1: who is asking. */
@Component({
  selector: 'dr-requestor-step',
  imports: [RadioGroup, TextQuestion],
  templateUrl: './requestor-step.html',
})
export class RequestorStep {
  readonly value = input.required<RequestorSection>();
  /** Messages by field within this section. */
  readonly errors = input<StepErrors>({});
  /**
   * What the person just changed, as a patch. Not the whole section: building that here from
   * `value()` would use whatever the input held at the last render, so two edits in quick
   * succession (browser autofill fills several fields in one go) would overwrite each other. The
   * parent applies each patch to its latest draft instead.
   */
  readonly changed = output<Partial<RequestorSection>>();

  protected readonly questions = REQUESTOR_QUESTIONS;
  protected readonly kinds = REQUESTER_KIND_OPTIONS;

  protected change(patch: Partial<RequestorSection>): void {
    this.changed.emit(patch);
  }

  protected onKind(value: string): void {
    this.change({ requester_kind: chosen(this.kinds, value) });
  }
}
