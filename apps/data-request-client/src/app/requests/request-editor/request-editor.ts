import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Banner, Button, Stepper } from '@health-ri/ui';
import type { Observable } from 'rxjs';
import { apiErrorMessage } from '../../core/api-error.model';
import type { AttachmentInfo, AttachmentKind, Request } from '../../core/request.model';
import { AttachmentService } from '../attachment.service';
import type { UploadState } from '../attachment.model';
import { RequestFormService, type FieldErrors, type Outcome } from '../request-form.service';
import { RequestService } from '../request.service';
import {
  SECTION_LABELS,
  STEP_STATE_LABELS,
  SectionId,
  type SectionContent,
} from '../section.model';
import { ApprovalsStep, type ChosenFile } from '../steps/approvals-step';
import { ConfirmationStep } from '../steps/confirmation-step';
import { ProjectStep } from '../steps/project-step';
import { RequestorStep } from '../steps/requestor-step';
import { SpeStep } from '../steps/spe-step';
import { Comments } from '../comments/comments';
import { RequestSummary } from '../request-summary/request-summary';

const LOAD_FAILED = 'Unable to load this request.';
const SAVE_FAILED = 'Unable to save this section.';
const SUBMIT_FAILED = 'Unable to submit this request.';
const UPLOAD_FAILED = 'Unable to upload this file.';
const REMOVE_FAILED = 'Unable to remove this file.';
const SUBMITTED_NOTICE = 'Your request has been submitted. Health-RI will contact you.';
const SAVE_REJECTED = 'Some answers in this section need attention.';
const SUBMIT_REJECTED = 'This request cannot be submitted yet. Check the sections marked below.';
const STEPPER_LABEL = 'Request progress';

/**
 * One request: a stepper over its sections while it is a draft and the signed-in person may edit
 * it, and a read-only summary otherwise (submitted, or not theirs to change).
 *
 * Leaving a section saves it, so nothing typed is lost by moving on, and a section the server
 * finds fault with keeps the person where they are.
 */
@Component({
  selector: 'dr-request-editor',
  imports: [
    RouterLink,
    Banner,
    Button,
    Stepper,
    RequestSummary,
    Comments,
    RequestorStep,
    ProjectStep,
    ApprovalsStep,
    SpeStep,
    ConfirmationStep,
  ],
  templateUrl: './request-editor.html',
  styleUrl: './request-editor.scss',
})
export class RequestEditor {
  /** Bound from the `:id` route parameter. */
  readonly id = input.required<string>();

  private readonly requests = inject(RequestService);
  private readonly forms = inject(RequestFormService);
  private readonly attachmentService = inject(AttachmentService);

  protected readonly request = rxResource({
    params: () => ({ id: this.id() }),
    stream: ({ params }) => this.requests.get(params.id),
  });

  protected readonly sectionId = SectionId;
  protected readonly stepperLabel = STEPPER_LABEL;
  protected readonly stateLabels = STEP_STATE_LABELS;
  protected readonly current = signal<SectionId>(SectionId.requestor);
  protected readonly errors = signal<FieldErrors>({});
  protected readonly saving = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  /** What is being edited: starts from the saved request, and starts over whenever that changes. */
  protected readonly draft = linkedSignal<SectionContent | null>(() =>
    this.request.hasValue() ? this.forms.contentOf(this.request.value()) : null,
  );

  /**
   * The attached documents. Held apart from the request on purpose: attaching one answers with the
   * whole request, and swapping that in would throw away answers typed but not saved yet.
   */
  protected readonly attachments = linkedSignal<readonly AttachmentInfo[]>(() =>
    this.request.hasValue() ? this.request.value().attachments : [],
  );
  protected readonly uploads = signal<Readonly<Partial<Record<AttachmentKind, UploadState>>>>({});

  protected readonly steps = computed(() => {
    const request = this.request.hasValue() ? this.request.value() : null;
    return request ? this.forms.steps(request, this.current(), this.errors()) : [];
  });
  protected readonly currentErrors = computed(() =>
    this.forms.errorsIn(this.current(), this.errors()),
  );
  protected readonly isLast = computed(() => this.forms.isLast(this.current()));
  protected readonly canGoBack = computed(() => this.forms.previous(this.current()) !== null);
  protected readonly currentLabel = computed(() => SECTION_LABELS[this.current()]);

  protected attach({ kind, file }: ChosenFile): void {
    const problem = this.attachmentService.problemWith(file);
    if (problem) {
      this.setUpload(kind, { progress: null, error: problem });
      return;
    }
    this.setUpload(kind, { progress: 0, error: null });
    this.attachmentService.upload(this.id(), kind, file).subscribe({
      next: (update) => {
        if (update.kind === 'progress') {
          this.setUpload(kind, { progress: update.percent, error: null });
        } else {
          this.attachments.set(update.request.attachments);
          this.setUpload(kind, { progress: null, error: null });
        }
      },
      error: (error: unknown) =>
        this.setUpload(kind, { progress: null, error: apiErrorMessage(error, UPLOAD_FAILED) }),
    });
  }

  protected detach(kind: AttachmentKind): void {
    this.attachmentService.remove(this.id(), kind).subscribe({
      next: (request) => {
        this.attachments.set(request.attachments);
        this.setUpload(kind, { progress: null, error: null });
      },
      error: (error: unknown) =>
        this.setUpload(kind, { progress: null, error: apiErrorMessage(error, REMOVE_FAILED) }),
    });
  }

  private setUpload(kind: AttachmentKind, state: UploadState): void {
    this.uploads.update((uploads) => ({ ...uploads, [kind]: state }));
  }

  protected loadError(): string {
    return apiErrorMessage(this.request.error(), LOAD_FAILED);
  }

  /** Applies what changed in `section` to the latest draft (see the steps' `changed` outputs). */
  protected edit<S extends SectionId>(section: S, patch: Partial<SectionContent[S]>): void {
    this.draft.update((draft) => (draft ? this.forms.withPatch(draft, section, patch) : draft));
  }

  /** `id` is what the stepper emits, which is one of the section ids it was given. */
  protected goTo(id: string): void {
    const target = this.forms.sectionOf(id);
    if (target) {
      this.leaveCurrent(() => this.current.set(target));
    }
  }

  protected next(): void {
    const target = this.forms.next(this.current());
    if (target) {
      this.goTo(target);
    }
  }

  protected back(): void {
    const target = this.forms.previous(this.current());
    if (target) {
      this.goTo(target);
    }
  }

  /** Saves the section being left if it has unsaved changes, then runs `afterwards`. */
  private leaveCurrent(afterwards: () => void): void {
    if (!this.isCurrentChanged()) {
      afterwards();
      return;
    }
    this.run(this.saveCurrent(), SAVE_FAILED, SAVE_REJECTED, (request) => {
      this.request.set(request);
      afterwards();
    });
  }

  protected submit(): void {
    const submitIt = () => {
      this.run(this.forms.submit(this.id()), SUBMIT_FAILED, SUBMIT_REJECTED, (request) => {
        this.request.set(request);
        this.notice.set(SUBMITTED_NOTICE);
      });
    };
    if (this.isCurrentChanged()) {
      this.run(this.saveCurrent(), SAVE_FAILED, SAVE_REJECTED, (request) => {
        this.request.set(request);
        submitIt();
      });
    } else {
      submitIt();
    }
  }

  private isCurrentChanged(): boolean {
    const saved = this.request.hasValue() ? this.forms.contentOf(this.request.value()) : null;
    const draft = this.draft();
    return saved && draft ? this.forms.isChanged(this.current(), saved, draft) : false;
  }

  private saveCurrent(): Observable<Outcome> {
    // Saving needs a loaded draft, which a section being shown guarantees.
    return this.forms.save(this.id(), this.current(), this.draft() as SectionContent);
  }

  /**
   * Runs a save or submit and sorts out its result: done (clear what was said about the section,
   * carry on), rejected (show the server's problems under `rejectedMessage` and go to the first
   * section that has some), or failed (say `failureMessage`).
   */
  private run(
    call: Observable<Outcome>,
    failureMessage: string,
    rejectedMessage: string,
    onDone: (request: Request) => void,
  ): void {
    this.saving.set(true);
    this.failure.set(null);
    this.notice.set(null);
    call.subscribe({
      next: (outcome) => {
        this.saving.set(false);
        if (outcome.kind === 'done') {
          this.errors.update((errors) => this.forms.withoutSection(errors, this.current()));
          onDone(outcome.request);
          return;
        }
        const errors = this.forms.errorsOf(outcome.problems);
        this.errors.set(errors);
        this.notice.set(null);
        this.failure.set(rejectedMessage);
        const first = this.forms.firstSectionWithErrors(errors);
        if (first) {
          this.current.set(first);
        }
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.failure.set(apiErrorMessage(error, failureMessage));
      },
    });
  }
}
