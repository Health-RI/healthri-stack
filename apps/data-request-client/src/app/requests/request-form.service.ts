import { HttpErrorResponse } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { RadioOption, StepperStep, StepState } from '@health-ri/ui';
import { catchError, map, of, throwError, type Observable } from 'rxjs';
import type { DatasetRef, FieldError, Request } from '../core/request.model';
import {
  DATA_KIND_OPTIONS,
  NOT_ANSWERED,
  NO,
  PURPOSE_OPTIONS,
  REQUESTER_KIND_OPTIONS,
  YES,
  optionLabel,
} from './choices';
import { QUESTIONS } from './questions';
import { RequestService } from './request.service';
import {
  SECTION_LABELS,
  SECTION_ORDER,
  type SectionContent,
  type SectionId,
  type StepErrors,
} from './section.model';

/** Messages by the field they belong to, addressed by path from the request: `project.title`. */
export type FieldErrors = Readonly<Record<string, string>>;

/** What happened to an attempt to save or submit: it went through, or the server found problems. */
export type Outcome =
  | { readonly kind: 'done'; readonly request: Request }
  | { readonly kind: 'rejected'; readonly problems: readonly FieldError[] };

export interface SummaryRow {
  readonly label: string;
  readonly value: string;
}

export interface SummarySection {
  readonly id: SectionId;
  readonly title: string;
  readonly rows: readonly SummaryRow[];
}

const UNPROCESSABLE_ENTITY = 422;

/** Which stored values are one of a few choices, so the summary can say the choice's words. */
const CHOICE_LABELS: ReadonlyMap<string, readonly RadioOption[]> = new Map<
  string,
  readonly RadioOption[]
>([
  ['requestor.requester_kind', REQUESTER_KIND_OPTIONS],
  ['project.purpose', PURPOSE_OPTIONS],
  ['project.data_kind', DATA_KIND_OPTIONS],
]);

const SECTION_LABEL_BY_ID = new Map<SectionId, string>(
  Object.entries(SECTION_LABELS) as [SectionId, string][],
);
const QUESTIONS_BY_SECTION = new Map<SectionId, Readonly<Record<string, string>>>(
  Object.entries(QUESTIONS) as [SectionId, Readonly<Record<string, string>>][],
);

/**
 * The rules of the request form that are not about drawing it: which step is in which state, what
 * a rejected save means, when a section has unsaved changes, and how a request is summarised.
 * Components call this and show what it returns. The server stays the authority on what is valid
 * and complete; nothing here decides that, it only reads what the server reported (`missing`, the
 * `422` problems).
 */
@Service()
export class RequestFormService {
  private readonly requests = inject(RequestService);

  /** The content of every section of `request`, ready to edit. */
  contentOf(request: Request): SectionContent {
    return {
      requestor: request.requestor,
      project: request.project,
      approvals: request.approvals,
      spe: request.spe,
      confirmation: request.confirmation,
    };
  }

  /** `content` with `patch` applied to one of its sections. */
  withPatch<S extends SectionId>(
    content: SectionContent,
    section: S,
    patch: Partial<SectionContent[S]>,
  ): SectionContent {
    const current = new Map(Object.entries(content)).get(section) as SectionContent[S];
    return { ...content, [section]: { ...current, ...patch } };
  }

  /** The stepper's steps: where the person is, and how each other section stands. */
  steps(request: Request, current: SectionId, errors: FieldErrors): StepperStep[] {
    const stateOf = (section: SectionId): StepState => {
      if (section === current) {
        return 'current';
      }
      if (this.hasError(errors, section)) {
        return 'error';
      }
      return request.missing.some((problem) => this.sectionOf(problem.field) === section)
        ? 'incomplete'
        : 'complete';
    };
    return SECTION_ORDER.map((section) => ({
      id: section,
      label: SECTION_LABEL_BY_ID.get(section) ?? section,
      state: stateOf(section),
      reachable: true,
    }));
  }

  /** The section a path like `project.title` belongs to, or `null` for one outside the sections. */
  sectionOf(path: string): SectionId | null {
    const head = path.split('.')[0];
    return SECTION_ORDER.find((section) => section === head) ?? null;
  }

  /** The first message for each field of `problems`. */
  errorsOf(problems: readonly FieldError[]): FieldErrors {
    const errors = new Map<string, string>();
    for (const problem of problems) {
      if (!errors.has(problem.field)) {
        errors.set(problem.field, problem.message);
      }
    }
    return Object.fromEntries(errors);
  }

  /** The messages for one section, keyed by field within it (`title`, not `project.title`). */
  errorsIn(section: SectionId, errors: FieldErrors): StepErrors {
    const prefix = `${section}.`;
    return Object.fromEntries(
      Object.entries(errors)
        .filter(([path]) => path.startsWith(prefix))
        .map(([path, message]) => [path.slice(prefix.length), message]),
    );
  }

  withoutSection(errors: FieldErrors, section: SectionId): FieldErrors {
    const prefix = `${section}.`;
    return Object.fromEntries(Object.entries(errors).filter(([path]) => !path.startsWith(prefix)));
  }

  /** The first section, in form order, that has a message. */
  firstSectionWithErrors(errors: FieldErrors): SectionId | null {
    return SECTION_ORDER.find((section) => this.hasError(errors, section)) ?? null;
  }

  private hasError(errors: FieldErrors, section: SectionId): boolean {
    return Object.keys(errors).some((path) => this.sectionOf(path) === section);
  }

  next(section: SectionId): SectionId | null {
    return SECTION_ORDER[SECTION_ORDER.indexOf(section) + 1] ?? null;
  }

  previous(section: SectionId): SectionId | null {
    const index = SECTION_ORDER.indexOf(section);
    return index > 0 ? (SECTION_ORDER[index - 1] ?? null) : null;
  }

  isLast(section: SectionId): boolean {
    return this.next(section) === null;
  }

  /** Whether one section's edited content differs from what was last saved. */
  isChanged(section: SectionId, saved: SectionContent, edited: SectionContent): boolean {
    const part = (content: SectionContent) =>
      JSON.stringify(new Map(Object.entries(content)).get(section));
    return part(saved) !== part(edited);
  }

  /** What an emptied text box means: no answer, not an answer of nothing. Typed text is kept as typed. */
  blankToNull(text: string): string | null {
    return text.trim() === '' ? null : text;
  }

  /** The dataset a request is about, from the link that brought the person here. */
  datasetFromParams(identifier: string | undefined, title: string | undefined): DatasetRef | null {
    const id = identifier?.trim();
    if (!id) {
      return null;
    }
    return { identifier: id, title: this.blankToNull(title ?? '') };
  }

  /**
   * Saves one section of `content`. A `422` becomes an [`Outcome`] with its problems; any other
   * failure is rethrown.
   */
  save(id: string, section: SectionId, content: SectionContent): Observable<Outcome> {
    switch (section) {
      case 'requestor':
        return this.outcome(this.requests.saveSection(id, section, content.requestor));
      case 'project':
        return this.outcome(this.requests.saveSection(id, section, content.project));
      case 'approvals':
        return this.outcome(this.requests.saveSection(id, section, content.approvals));
      case 'spe':
        return this.outcome(this.requests.saveSection(id, section, content.spe));
      case 'confirmation':
        return this.outcome(this.requests.saveSection(id, section, content.confirmation));
    }
  }

  submit(id: string): Observable<Outcome> {
    return this.outcome(this.requests.submit(id));
  }

  private outcome(call: Observable<Request>): Observable<Outcome> {
    return call.pipe(
      map((request): Outcome => ({ kind: 'done', request })),
      catchError((error: unknown) => {
        const problems = this.problemsIn(error);
        return problems ? of<Outcome>({ kind: 'rejected', problems }) : throwError(() => error);
      }),
    );
  }

  private problemsIn(error: unknown): readonly FieldError[] | null {
    if (!(error instanceof HttpErrorResponse) || error.status !== UNPROCESSABLE_ENTITY) {
      return null;
    }
    const body: unknown = error.error;
    const problems =
      typeof body === 'object' && body !== null ? (body as { problems?: unknown }).problems : null;
    return Array.isArray(problems) ? (problems as FieldError[]) : null;
  }

  /** Every section as a titled list of its questions and the answers given. */
  summarize(request: Request): SummarySection[] {
    const content = new Map(Object.entries(this.contentOf(request)));
    return SECTION_ORDER.map((section) => {
      const questions = QUESTIONS_BY_SECTION.get(section) ?? {};
      const answers = new Map(Object.entries(content.get(section) ?? {}));
      return {
        id: section,
        title: SECTION_LABEL_BY_ID.get(section) ?? section,
        rows: Object.entries(questions).map(([field, label]) => ({
          label,
          value: this.display(`${section}.${field}`, answers.get(field)),
        })),
      };
    });
  }

  private display(path: string, value: unknown): string {
    if (value === null || value === undefined || value === '') {
      return NOT_ANSWERED;
    }
    if (typeof value === 'boolean') {
      return value ? YES : NO;
    }
    const choices = CHOICE_LABELS.get(path);
    return choices ? optionLabel(choices, String(value)) : String(value);
  }
}
