import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Banner, Button, Checkbox, FileUpload, RadioGroup, Stepper } from '@health-ri/ui';
import type { StepState, StepperStep } from '@health-ri/ui';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { ResourceDisplayService } from '../resource-display.service';
import { ViolationTextService } from '../violation-text.service';
import type { PartCount, PlannedRecord, RecordOutcome, SchemaCheck } from './resource-import.model';
import { RecordStatuses, ResourceImportService } from './resource-import.service';

/** The router's name for a navigation the browser's back or forward button caused. */
const POP_STATE_TRIGGER = 'popstate';

/** The two answers to "after importing", as the radio group names them. */
const SAVE_AS_DRAFTS = 'drafts';
const SAVE_AS_PUBLISHED = 'published';

/** The words a screen reader gets for each step's state. */
const STEP_STATE_LABELS: Readonly<Record<StepState, string>> = {
  current: 'current step',
  complete: 'done',
  incomplete: 'not started',
  error: 'has a problem',
};

/** What the person is told about each way a record's import can end. */
const OUTCOME_TEXT: Readonly<Record<RecordOutcome['outcome'], string>> = {
  created: 'Imported',
  already_exists: 'Already in the FDP',
  invalid: 'Not imported',
  unknown_record: 'Not found in the file',
  failed: 'Not imported',
};

/**
 * Importing a file that describes several records: choose the file, check what it holds and pick
 * which records to create, then see what was made. What the records are and whether each is
 * acceptable is the server's call; what has been chosen so far lives in `ResourceImportService`.
 * This only shows it and passes on what the person does.
 */
@Component({
  selector: 'fdp-resource-import',
  imports: [Banner, Breadcrumbs, Button, Checkbox, FileUpload, RadioGroup, RouterLink, Stepper],
  templateUrl: './resource-import.html',
  styleUrl: './resource-import.scss',
})
export class ResourceImport implements OnInit {
  protected readonly service = inject(ResourceImportService);
  private readonly router = inject(Router);
  private readonly display = inject(ResourceDisplayService);
  private readonly violationText = inject(ViolationTextService);

  protected readonly breadcrumbs: readonly Breadcrumb[] = [
    { label: 'Catalogue', link: ['/resources'] },
    { label: 'Import records' },
  ];

  protected readonly stepLabels = STEP_STATE_LABELS;
  protected readonly pasted = signal('');

  protected readonly steps = computed<StepperStep[]>(() => {
    const step = this.service.step();
    const reviewed = this.service.plan() !== null;
    return [
      {
        id: 'file',
        label: 'Choose a file',
        state: step === 'file' ? 'current' : 'complete',
        reachable: step !== 'done',
      },
      {
        id: 'review',
        label: 'Check the records',
        state: step === 'review' ? 'current' : step === 'done' ? 'complete' : 'incomplete',
        reachable: reviewed && step !== 'done',
      },
      {
        id: 'done',
        label: 'Imported',
        state: step === 'done' ? 'current' : 'incomplete',
        reachable: false,
      },
    ];
  });

  protected readonly saveOptions = [
    { value: SAVE_AS_DRAFTS, label: 'Save as drafts' },
    { value: SAVE_AS_PUBLISHED, label: 'Publish the records that are ready' },
  ];

  protected readonly saveChoice = computed(() =>
    this.service.publish() ? SAVE_AS_PUBLISHED : SAVE_AS_DRAFTS,
  );

  /** What will become of the chosen records, e.g. "(2 as drafts, 1 published)". */
  protected readonly savedText = computed(() => {
    const { drafts, published } = this.service.savedAs();
    const parts = [
      ...(drafts > 0 ? [`${String(drafts)} as ${drafts === 1 ? 'draft' : 'drafts'}`] : []),
      ...(published > 0 ? [`${String(published)} published`] : []),
    ];
    return parts.length > 0 ? `(${parts.join(', ')})` : '';
  });

  protected readonly statuses = RecordStatuses;

  /**
   * A fresh visit starts over. Coming back with the browser's back button (from a record that was
   * just imported, say) keeps what the person had, so the result and its undo are still there.
   */
  ngOnInit(): void {
    if (this.router.currentNavigation()?.trigger !== POP_STATE_TRIGGER) {
      this.service.reset();
    }
  }

  protected onStepSelected(id: string): void {
    if (id === 'file') {
      this.service.chooseAnotherFile();
    } else if (id === 'review') {
      this.service.backToReview();
    }
  }

  protected onFile(file: File): void {
    void this.service.readFile(file);
  }

  protected onPasteInput(event: Event): void {
    this.pasted.set((event.target as HTMLTextAreaElement).value);
  }

  protected readPasted(): void {
    void this.service.readTurtle(this.pasted(), null);
  }

  protected onSaveChoice(value: string): void {
    this.service.publish.set(value === SAVE_AS_PUBLISHED);
  }

  protected title(record: PlannedRecord): string {
    return this.display.title(record);
  }

  protected statusText(record: PlannedRecord): string {
    switch (record.status) {
      case RecordStatuses.ready:
        return 'Ready';
      case RecordStatuses.invalid:
        return `Does not meet ${this.failingSchemas(record)}`;
      case RecordStatuses.noSchema:
        return 'No schema for this type';
      case RecordStatuses.alreadyExists:
        return 'Already in the FDP';
    }
  }

  protected failingSchemas(record: PlannedRecord): string {
    return record.checks
      .filter((check) => !check.conforms)
      .map((check) => check.label)
      .join(', ');
  }

  /** Why a record that does not conform is not, one plain sentence per problem. */
  protected problems(check: SchemaCheck): string[] {
    return check.report.violations.map((violation) =>
      this.violationText.describe(violation, this.violationText.fieldName(violation.result_path)),
    );
  }

  protected moreProblems(check: SchemaCheck): number {
    return Math.max(0, check.violation_count - check.report.violations.length);
  }

  protected partLabel(part: PartCount): string {
    const name =
      part.class === null || part.class === undefined
        ? 'Other'
        : this.display.typeLabel(part.class);
    return `${String(part.count)} × ${name}`;
  }

  protected outcomeText(outcome: RecordOutcome): string {
    if (outcome.outcome === 'created') {
      return outcome.state === 'published' ? 'Published' : 'Saved as a draft';
    }
    return OUTCOME_TEXT[outcome.outcome];
  }

  protected rowLabel(outcome: RecordOutcome): string {
    return outcome.title ?? outcome.key;
  }
}
