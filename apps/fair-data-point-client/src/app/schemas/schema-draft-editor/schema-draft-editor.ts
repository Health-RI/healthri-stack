import type { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Banner, Button, Checkbox, TextField } from '@health-ri/ui';
import { isApiErrorBody } from '../../core/api-error.model';
import { isNotFoundError } from '../../core/http-error';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { SchemaPicker } from '../../shared/schema-picker/schema-picker';
import { ShaclDocumentField } from '../../shared/shacl-document-field/shacl-document-field';
import { FlashMessageService } from '../../shared/flash-message/flash-message.service';
import type { DraftRequest } from '../schema-draft.model';
import { SchemaRelease } from '../schema-release/schema-release';
import { SchemaService } from '../schema.service';

const DRAFT_OPENED_MESSAGE =
  'Draft opened. Nothing is released yet: release it from this page when it is ready.';

const DRAFT_DISCARDED_MESSAGE =
  'Draft discarded. The schema was never released, so it is gone too.';

const UNSAVED_CHANGES_MESSAGE =
  'Save your changes before releasing: only the saved draft is released.';

@Component({
  selector: 'fdp-schema-draft-editor',
  imports: [
    RouterLink,
    Banner,
    Breadcrumbs,
    SchemaPicker,
    SchemaRelease,
    ShaclDocumentField,
    Button,
    Checkbox,
    TextField,
  ],
  templateUrl: './schema-draft-editor.html',
  styleUrl: './schema-draft-editor.scss',
})
export class SchemaDraftEditor {
  // Bound from the `:schemaId` route param via `withComponentInputBinding()`.
  readonly schemaId = input.required<string>();

  private readonly schemaService = inject(SchemaService);
  private readonly router = inject(Router);
  private readonly flash = inject(FlashMessageService);

  protected readonly existingDraft = rxResource({
    params: () => ({ schemaId: this.schemaId() }),
    stream: ({ params }) => this.schemaService.getDraft(params.schemaId),
  });

  // With no draft open, a new one starts from the family's current released version rather than
  // from nothing. Idle (no request) while a draft exists or is still loading.
  protected readonly startingPoint = rxResource({
    params: () =>
      this.existingDraft.hasValue() && this.existingDraft.value() === null
        ? { schemaId: this.schemaId() }
        : undefined,
    stream: ({ params }) => this.schemaService.getCurrentAsDraft(params.schemaId),
  });

  // `existingDraft.value()` is `null` (a real, settled value — no draft open) or the draft once
  // loaded; template branches check `.error()`/`.isLoading()` first rather than truthy-gating on
  // `.value()` itself, since `null` is a legitimate resolved value here (see schema-detail.html's
  // identical note on why an empty-but-loaded value must not be read as "still loading").
  protected readonly isEditMode = computed(() => {
    const value = this.existingDraft.value();
    return value !== undefined && value !== null;
  });

  // Prefills once from the loaded draft (or stays at its create-mode default), then stays
  // writable for the user's own edits — same `linkedSignal` pattern as `ResourceEditor.turtleText`.
  private readonly prefill = computed(
    () => this.existingDraft.value() ?? this.startingPoint.value() ?? undefined,
  );
  protected readonly label = linkedSignal(() => this.prefill()?.summary.label ?? '');
  protected readonly shaclDocument = linkedSignal(() => this.prefill()?.shaclDocument ?? '');
  protected readonly abstractSchema = linkedSignal(
    () => this.prefill()?.summary.abstract_schema ?? false,
  );
  protected readonly extendSchemaIds = linkedSignal(
    () => this.prefill()?.summary.extend_schema_ids ?? [],
  );

  protected readonly heading = computed(() => (this.isEditMode() ? 'Edit draft' : 'Start a draft'));

  /** Schemas, then the schema by name (the draft's, or the released one it starts from). */
  protected readonly breadcrumbs = computed((): Breadcrumb[] => [
    { label: 'Schemas', link: ['/schemas'] },
    { label: this.prefill()?.summary.label ?? 'Schema', link: ['/schemas', this.schemaId()] },
    { label: this.heading() },
  ]);

  /** Whether the form holds edits the saved draft does not, which a release would leave behind. */
  protected readonly releaseBlockedReason = computed((): string | null => {
    const saved = this.existingDraft.value();
    if (saved === undefined || saved === null) {
      return null;
    }
    const savedExtends = [...saved.summary.extend_schema_ids].sort().join();
    const changed =
      this.label().trim() !== saved.summary.label ||
      this.shaclDocument().trim() !== saved.shaclDocument.trim() ||
      this.abstractSchema() !== saved.summary.abstract_schema ||
      [...this.extendSchemaIds()].sort().join() !== savedExtends;
    return changed ? UNSAVED_CHANGES_MESSAGE : null;
  });

  protected readonly isSubmitting = signal(false);
  protected readonly isDeleting = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly savedMessage = signal<string | null>(null);

  protected onLabelInput(event: Event): void {
    this.label.set((event.target as HTMLInputElement).value);
  }

  protected onAbstractSchemaChange(event: Event): void {
    this.abstractSchema.set((event.target as HTMLInputElement).checked);
  }

  protected submit(): void {
    this.submitError.set(null);
    this.savedMessage.set(null);

    const label = this.label().trim();
    const shaclDocument = this.shaclDocument().trim();
    if (label.length === 0 || shaclDocument.length === 0) {
      this.submitError.set('Enter both a label and a SHACL document before submitting.');
      return;
    }

    const request: DraftRequest = {
      label,
      shacl_document: shaclDocument,
      abstract_schema: this.abstractSchema(),
      extend_schema_ids: this.extendSchemaIds(),
    };

    const wasEditMode = this.isEditMode();
    this.isSubmitting.set(true);
    const save$ = wasEditMode
      ? this.schemaService.updateDraft(this.schemaId(), request)
      : this.schemaService.createDraft(this.schemaId(), request);

    save$.subscribe({
      next: () => {
        this.isSubmitting.set(false);
        // Editing an already-open draft reloads in place; creating a brand-new one navigates to
        // schema-detail instead (see schema-versions.spec.ts's "Start draft" flow, which depends on
        // landing back on schema-detail rather than staying on this now-edit-mode editor).
        if (wasEditMode) {
          this.existingDraft.reload();
          this.savedMessage.set('Draft saved.');
        } else {
          this.flash.show(DRAFT_OPENED_MESSAGE);
          void this.router.navigate(['/schemas', this.schemaId()]);
        }
      },
      error: (error: HttpErrorResponse) => {
        this.isSubmitting.set(false);
        // Same plain `AppError` shape as schema creation (milestone 4) — no `ValidationReport`
        // path here.
        this.submitError.set(
          isApiErrorBody(error.error) ? error.error.error : 'Unable to save this draft.',
        );
      },
    });
  }

  /** A release lands on the versions, where the new one is now listed as the latest. */
  protected onReleased(version: string): void {
    this.flash.show(`Version ${version} is released.`);
    void this.router.navigate(['/schemas', this.schemaId(), 'versions']);
  }

  protected deleteDraft(): void {
    this.submitError.set(null);
    this.isDeleting.set(true);
    this.schemaService.deleteDraft(this.schemaId()).subscribe({
      next: () => {
        this.isDeleting.set(false);
        this.afterDiscard();
      },
      error: () => {
        this.isDeleting.set(false);
        this.submitError.set('Unable to delete this draft.');
      },
    });
  }

  /**
   * A discarded draft of a released schema leaves the schema as it was, so the editor reloads into
   * its empty state; a schema that was never released is gone with its draft, so there is nothing
   * to reload and the way on is the list of drafts.
   */
  private afterDiscard(): void {
    this.schemaService.get(this.schemaId()).subscribe({
      next: () => {
        this.existingDraft.reload();
      },
      error: (error: HttpErrorResponse) => {
        if (isNotFoundError(error)) {
          this.flash.show(DRAFT_DISCARDED_MESSAGE);
          void this.router.navigate(['/schemas/drafts']);
        } else {
          this.existingDraft.reload();
        }
      },
    });
  }
}
