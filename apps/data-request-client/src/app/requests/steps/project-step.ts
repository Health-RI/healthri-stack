import { Component, input, output } from '@angular/core';
import { RadioGroup } from '@health-ri/ui';
import type { ProjectSection } from '../../core/request.model';
import { TextQuestion } from '../../shared/text-question';
import type { StepErrors } from '../section.model';
import { YesNoField } from '../../shared/yes-no-field';
import { DATA_KIND_OPTIONS, PURPOSE_OPTIONS, chosen } from '../choices';
import { PROJECT_QUESTIONS } from '../questions';

/** Step 2: the project and the data it needs. */
@Component({
  selector: 'dr-project-step',
  imports: [RadioGroup, TextQuestion, YesNoField],
  templateUrl: './project-step.html',
})
export class ProjectStep {
  readonly value = input.required<ProjectSection>();
  /** Messages by field within this section. */
  readonly errors = input<StepErrors>({});
  /**
   * What the person just changed, as a patch. Not the whole section: building that here from
   * `value()` would use whatever the input held at the last render, so two edits in quick
   * succession (browser autofill fills several fields in one go) would overwrite each other. The
   * parent applies each patch to its latest draft instead.
   */
  readonly changed = output<Partial<ProjectSection>>();

  protected readonly questions = PROJECT_QUESTIONS;
  protected readonly purposes = PURPOSE_OPTIONS;
  protected readonly dataKinds = DATA_KIND_OPTIONS;

  protected change(patch: Partial<ProjectSection>): void {
    this.changed.emit(patch);
  }

  protected onPurpose(value: string): void {
    this.change({ purpose: chosen(this.purposes, value) });
  }

  protected onDataKind(value: string): void {
    this.change({ data_kind: chosen(this.dataKinds, value) });
  }
}
