import { Component, computed, input, output } from '@angular/core';
import { FileUpload } from '@health-ri/ui';
import type { ApprovalsSection, AttachmentInfo, AttachmentKind } from '../../core/request.model';
import { TextQuestion } from '../../shared/text-question';
import { YesNoField } from '../../shared/yes-no-field';
import {
  ATTACHMENT_HINT,
  ATTACHMENT_LABELS,
  ATTACHMENT_MEDIA_TYPES,
  type UploadState,
} from '../attachment.model';
import { APPROVALS_QUESTIONS } from '../questions';
import type { StepErrors } from '../section.model';

/** A file chosen for one of the documents. */
export interface ChosenFile {
  readonly kind: AttachmentKind;
  readonly file: File;
}

/** Step 3: approvals, plans and statements, and the documents that go with them. */
@Component({
  selector: 'dr-approvals-step',
  imports: [FileUpload, TextQuestion, YesNoField],
  templateUrl: './approvals-step.html',
})
export class ApprovalsStep {
  readonly value = input.required<ApprovalsSection>();
  /** Messages by field within this section. */
  readonly errors = input<StepErrors>({});
  /** The documents already attached. */
  readonly attachments = input<readonly AttachmentInfo[]>([]);
  /** How each document's upload stands, by kind. */
  readonly uploads = input<Readonly<Partial<Record<AttachmentKind, UploadState>>>>({});

  /**
   * What the person just changed, as a patch. Not the whole section: building that here from
   * `value()` would use whatever the input held at the last render, so two edits in quick
   * succession (browser autofill fills several fields in one go) would overwrite each other. The
   * parent applies each patch to its latest draft instead.
   */
  readonly changed = output<Partial<ApprovalsSection>>();
  readonly fileChosen = output<ChosenFile>();
  readonly fileRemoved = output<AttachmentKind>();

  protected readonly questions = APPROVALS_QUESTIONS;
  protected readonly accept = ATTACHMENT_MEDIA_TYPES;
  protected readonly hint = ATTACHMENT_HINT;
  protected readonly labels = ATTACHMENT_LABELS;

  /** The documents worth asking for, given the answers so far. */
  protected readonly wanted = computed((): AttachmentKind[] => {
    const answers = this.value();
    const wanted: AttachmentKind[] = [];
    if (answers.institute_approval || answers.ethics_approval || answers.non_wmo_declaration) {
      wanted.push('approvals');
    }
    if (answers.has_research_proposal) {
      wanted.push('research_proposal');
    }
    if (answers.has_dmp) {
      wanted.push('dmp');
    }
    return wanted;
  });

  private readonly attached = computed(
    () => new Map(this.attachments().map((attachment) => [attachment.kind, attachment.file_name])),
  );
  private readonly states = computed(() => new Map(Object.entries(this.uploads())));

  protected fileOf(kind: AttachmentKind): { name: string } | null {
    const name = this.attached().get(kind);
    return name === undefined ? null : { name };
  }

  protected stateOf(kind: AttachmentKind): UploadState | undefined {
    return this.states().get(kind);
  }

  protected change(patch: Partial<ApprovalsSection>): void {
    this.changed.emit(patch);
  }
}
