import { Service, computed, inject, signal } from '@angular/core';
import { type Observable, catchError, firstValueFrom, map, of } from 'rxjs';
import { refusalMessage } from '../../core/http-error';
import { ResourceDisplayService } from '../resource-display.service';
import { ResourceImportApi } from './resource-import.api';
import type {
  DiscardResult,
  ImportPlan,
  ImportRequest,
  ImportResult,
  PlannedRecord,
  RecordStatus,
} from './resource-import.model';

/** The steps of an import, in order. */
export type ImportStep = 'file' | 'review' | 'done';

/** The statuses a record can have, named once so nothing spells them as bare strings. */
export const RecordStatuses = {
  ready: 'ready',
  invalid: 'invalid',
  noSchema: 'no_schema',
  alreadyExists: 'already_exists',
} as const satisfies Record<string, RecordStatus>;

/** What the person is told when the server's own words are not available. */
export const IMPORT_FAILED_MESSAGE = 'The import could not be completed. Try again in a moment.';

/** From this many records a text is several, and is better imported than written as one. */
export const SEVERAL_RECORDS = 2;

/** How the records of a file add up, for the line above the list. */
export interface PlanTally {
  readonly ready: number;
  readonly needsAttention: number;
  readonly alreadyExists: number;
}

/**
 * Importing a file that describes many records: reading it, choosing which of its records to
 * create, importing them and undoing that. The server decides what the records are and whether
 * each is acceptable (`resource_import.rs`); this holds what the person has chosen so far and
 * turns it into the request. It is root-provided, so `reset` starts each visit to the page clean.
 */
@Service()
export class ResourceImportService {
  private readonly api = inject(ResourceImportApi);
  private readonly display = inject(ResourceDisplayService);

  readonly step = signal<ImportStep>('file');
  readonly fileName = signal<string | null>(null);
  readonly busy = signal(false);
  /** Why the last step could not be taken, in the server's words when it gave any. */
  readonly error = signal<string | null>(null);
  readonly plan = signal<ImportPlan | null>(null);
  /** Whether the records that conform are published, rather than kept as drafts. */
  readonly publish = signal(false);
  readonly result = signal<ImportResult | null>(null);
  readonly discarded = signal<DiscardResult | null>(null);

  private readonly turtle = signal('');
  private readonly chosen = signal<ReadonlySet<string>>(new Set());

  readonly records = computed(() => this.plan()?.records ?? []);

  readonly selected = computed(() =>
    this.records().filter((record) => this.chosen().has(record.key)),
  );

  readonly tally = computed<PlanTally>(() => {
    const records = this.records();
    const count = (...statuses: readonly RecordStatus[]): number =>
      records.filter((record) => statuses.includes(record.status)).length;
    return {
      ready: count(RecordStatuses.ready),
      needsAttention: count(RecordStatuses.invalid, RecordStatuses.noSchema),
      alreadyExists: count(RecordStatuses.alreadyExists),
    };
  });

  /** Records the import created as drafts, which `discard` can remove. */
  readonly createdDrafts = computed(
    () =>
      this.result()?.outcomes.filter(
        (outcome) => outcome.outcome === 'created' && outcome.state === 'draft',
      ).length ?? 0,
  );

  /** What the person asked for, split by what will become of each record. */
  readonly savedAs = computed(() => {
    const selected = this.selected();
    const drafts = selected.filter(
      (record) => !this.publish() || record.status === RecordStatuses.invalid,
    ).length;
    return { drafts, published: selected.length - drafts };
  });

  /**
   * How many records `turtle` holds, or `null` when that cannot be said (it is not valid Turtle
   * yet, as it is while someone is still typing it).
   */
  recordCount(turtle: string): Observable<number | null> {
    return this.api.outline(turtle).pipe(
      map((outline) => outline.record_count),
      catchError(() => of(null)),
    );
  }

  /** Reads text the person was writing in the form, so the import can start from the review. */
  async startFromText(turtle: string): Promise<void> {
    await this.readTurtle(turtle, null);
  }

  /** Starts over, for a visit to the page. */
  reset(): void {
    this.step.set('file');
    this.fileName.set(null);
    this.busy.set(false);
    this.error.set(null);
    this.plan.set(null);
    this.publish.set(false);
    this.result.set(null);
    this.discarded.set(null);
    this.turtle.set('');
    this.chosen.set(new Set());
  }

  /** Back to choosing a file; what was typed or chosen there is left behind. */
  chooseAnotherFile(): void {
    this.reset();
  }

  backToReview(): void {
    if (this.plan() !== null && this.step() !== 'done') {
      this.step.set('review');
    }
  }

  /** Reads a chosen file and asks the server what it holds. */
  async readFile(file: File): Promise<void> {
    await this.readTurtle(await file.text(), file.name);
  }

  /** Reads pasted text and asks the server what it holds. */
  async readTurtle(turtle: string, name: string | null): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const plan = await firstValueFrom(this.api.preview(turtle));
      this.turtle.set(turtle);
      this.fileName.set(name);
      this.plan.set(plan);
      this.chosen.set(
        new Set(
          plan.records
            .filter((record) => record.status === RecordStatuses.ready)
            .map((record) => record.key),
        ),
      );
      this.step.set('review');
    } catch (error) {
      this.error.set(this.messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  isChosen(record: PlannedRecord): boolean {
    return this.chosen().has(record.key);
  }

  /** A record a published record already describes cannot be imported again. */
  canChoose(record: PlannedRecord): boolean {
    return record.status !== RecordStatuses.alreadyExists;
  }

  toggle(record: PlannedRecord): void {
    if (!this.canChoose(record)) {
      return;
    }
    this.chosen.update((chosen) => {
      const next = new Set(chosen);
      if (!next.delete(record.key)) {
        next.add(record.key);
      }
      return next;
    });
  }

  /** The record's types as the words a person uses, e.g. "Dataset · Resource". */
  typeLabels(record: PlannedRecord): string {
    return this.display.typeLabels(record).join(' · ');
  }

  /** The request that imports the chosen records; an invalid one is sent as "anyway". */
  request(): ImportRequest {
    return {
      turtle: this.turtle(),
      state: this.publish() ? 'published' : 'draft',
      records: this.selected().map((record) => ({
        key: record.key,
        schema_ids: record.checks.map((check) => check.schema_id),
        anyway: record.status === RecordStatuses.invalid,
      })),
    };
  }

  /** Imports the chosen records. Each one succeeds or fails on its own; the result says which. */
  async importSelected(): Promise<void> {
    if (this.selected().length === 0) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      this.result.set(await firstValueFrom(this.api.import(this.request())));
      this.discarded.set(null);
      this.step.set('done');
    } catch (error) {
      this.error.set(this.messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  /** Removes the drafts this import created that nobody has edited since. */
  async discard(): Promise<void> {
    const batchId = this.result()?.batch_id;
    if (batchId === undefined) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      this.discarded.set(await firstValueFrom(this.api.discard(batchId)));
    } catch (error) {
      this.error.set(this.messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  private messageOf(error: unknown): string {
    return refusalMessage(error) ?? IMPORT_FAILED_MESSAGE;
  }
}
