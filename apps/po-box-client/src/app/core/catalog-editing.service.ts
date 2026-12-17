import { HttpErrorResponse } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from './api-error';
import {
  CatalogField,
  JIRA_FIELD_PREFIX,
  MAX_TEXT_CHARS,
  PROJECT_KIND,
  RepositoryPart,
  repositoryField,
  type BoardForm,
  type CatalogEntry,
  type EntryForm,
  type FieldProblem,
  type ProductChange,
  type ProductKind,
  type RepositoryForm,
  type StoredCatalogEntry,
} from './catalog.model';
import { CatalogService } from './catalog.service';
import { DEFAULT_CHANGES_PAGE_SIZE, FIRST_CHANGES_PAGE } from './changes-paging';

/** The status the server answers a change that breaks a rule with: the inputs to fix come with it. */
const HTTP_UNPROCESSABLE = 422;

/** The status the server answers a change that starts from a version the entry no longer has. */
const HTTP_PRECONDITION_FAILED = 412;

/** What to tell the person when the entry they were saving was removed by someone else meanwhile. */
const REMOVED_MEANWHILE_MESSAGE =
  'This entry was removed while you were editing it, so nothing was saved. Go back to the list to see what is there now.';

/** An input of one repository, as the server names it. */
const REPOSITORY_INPUT = /^repositories\[\d+\]\.(id|name|description|repo|paths)$/;
/** An input of one board (Jira project), as the server names it. */
const BOARD_INPUT = /^jira_projects\[\d+\]\.project_key$/;
const KNOWN_INPUTS: readonly string[] = [
  CatalogField.id,
  CatalogField.name,
  CatalogField.summary,
  CatalogField.description,
  CatalogField.jiraProjects,
  CatalogField.repositories,
];

/** What an input is called in the record of changes, which names them as the server does. */
const CHANGED_INPUT_LABELS: ReadonlyMap<string, string> = new Map([
  [CatalogField.id, 'the id'],
  [CatalogField.name, 'the name'],
  [CatalogField.summary, 'the summary'],
  [CatalogField.description, 'the description'],
  [CatalogField.kind, 'the kind'],
  [CatalogField.jiraProjects, 'the boards'],
  [CatalogField.repositories, 'the repositories'],
]);

/** What saving the form came to. */
export type SaveOutcome =
  | { saved: StoredCatalogEntry }
  /** The server refused: these are the inputs to fix. Nothing was written. */
  | { problems: FieldProblem[] }
  /**
   * Someone else saved the entry after the person opened it, so nothing was written. Their version
   * and who saved it come with it, for the person to choose between.
   */
  | { conflict: SaveConflict }
  /** The call failed some other way; the message says so in words for the person. */
  | { error: string };

/** What the person needs to decide after a save that would have undone someone else's. */
export interface SaveConflict {
  /** The entry as it is now, with the revision a save over it has to start from. */
  latest: StoredCatalogEntry;
  /** The newest change the record holds for the entry, when it holds one: who saved, and when. */
  change: ProductChange | null;
}

/** The entry a change replaces, and the version of it the person was looking at. */
export interface SaveTarget {
  id: string;
  revision: string;
}

/**
 * Everything the edit form needs that is not drawing it: turning an entry into what is typed and
 * back, saving it, and finding which message belongs beside which input. Keeping it here, apart
 * from the components, is what lets each rule have a test of its own.
 */
@Service()
export class CatalogEditing {
  private readonly catalog = inject(CatalogService);

  /** A form for a new entry of this kind: nothing typed, and one repository to fill in. */
  blank(kind: ProductKind): EntryForm {
    return {
      id: '',
      name: '',
      summary: '',
      description: '',
      kind,
      boards: [this.blankBoard()],
      repositories: [this.blankRepository()],
    };
  }

  /** What is typed for a board the person has just added. */
  blankBoard(): BoardForm {
    return { projectKey: '' };
  }

  /** What is typed for a repository the person has just added. */
  blankRepository(): RepositoryForm {
    return {
      id: '',
      name: '',
      description: '',
      repo: '',
      paths: '',
      sourceDigest: false,
      read: true,
    };
  }

  /** The form an existing entry starts as. */
  formOf(entry: CatalogEntry): EntryForm {
    return {
      id: entry.id,
      name: entry.name,
      summary: entry.summary,
      description: entry.description,
      kind: entry.kind,
      boards: entry.jira_projects.map((board) => ({ projectKey: board.project_key })),
      repositories: entry.repositories.map((repository) => ({
        id: repository.id ?? '',
        name: repository.name ?? '',
        description: repository.description ?? '',
        repo: repository.repo,
        paths: repository.paths.join('\n'),
        sourceDigest: repository.source_digest,
        read: repository.read,
      })),
    };
  }

  /**
   * What the form says as an entry to send. Nothing is refused here: the rules about what the
   * values may be are the server's, which answers with the inputs to fix. The one thing the form
   * checks before sending is the length of a text ([`lengthProblems`]), only so that the person is
   * told while typing and not after pressing Save; the server holds the same limit.
   */
  entryOf(form: EntryForm): CatalogEntry {
    const isProject = form.kind === PROJECT_KIND;
    return {
      id: form.id,
      name: form.name,
      summary: form.summary,
      description: form.description,
      kind: form.kind,
      jira_projects: form.boards.map((board) => ({ project_key: board.projectKey })),
      // A repository of a project has an identity of its own; a product is its one repository.
      repositories: form.repositories.map((repository) => ({
        id: isProject ? repository.id : null,
        name: isProject ? repository.name : null,
        description: isProject ? repository.description : null,
        repo: repository.repo,
        paths: repository.paths
          .split('\n')
          .map((path) => path.trim())
          .filter((path) => path !== ''),
        source_digest: repository.sourceDigest,
        read: repository.read,
      })),
    };
  }

  /**
   * Saves the form: adds it as a new entry when `target` is `null`, otherwise replaces the entry
   * `target` names, which the server refuses if it is no longer the version the person started from.
   */
  async save(target: SaveTarget | null, form: EntryForm): Promise<SaveOutcome> {
    const entry = this.entryOf(form);
    try {
      const saved = await firstValueFrom(
        target === null
          ? this.catalog.add(entry)
          : this.catalog.replace(target.id, target.revision, entry),
      );
      return { saved };
    } catch (error) {
      if (target !== null && this.isChangedMeanwhile(error)) {
        return this.conflictOver(target.id);
      }
      const problems = this.problemsOf(error);
      return problems === null ? { error: errorMessage(error) } : { problems };
    }
  }

  /** Whether the server refused a change because the entry is not the version it started from. */
  isChangedMeanwhile(error: unknown): boolean {
    return error instanceof HttpErrorResponse && error.status === HTTP_PRECONDITION_FAILED;
  }

  /**
   * What to put before the person after a refused save of the entry `id`: the entry as it is now
   * and who last changed it. When the entry cannot be read again the person is told so in words, as
   * for any other failure; when it is gone, that it was removed.
   */
  private async conflictOver(id: string): Promise<SaveOutcome> {
    try {
      const [entries, changes] = await Promise.all([
        firstValueFrom(this.catalog.list()),
        firstValueFrom(this.catalog.changes(FIRST_CHANGES_PAGE, DEFAULT_CHANGES_PAGE_SIZE)),
      ]);
      const latest = entries.find((candidate) => candidate.id === id);
      if (latest === undefined) {
        return { error: REMOVED_MEANWHILE_MESSAGE };
      }
      // Newest first: the first change of this entry is the one that made it what it is now.
      const change = changes.items.find((candidate) => candidate.product_id === id) ?? null;
      return { conflict: { latest, change } };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }

  /** Removes the entry; the message says what went wrong, or `null` when it is gone. */
  async remove(entry: StoredCatalogEntry): Promise<string | null> {
    try {
      await firstValueFrom(this.catalog.remove(entry));
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }

  /** The inputs the server asked to be fixed, or `null` when the failure was of another kind. */
  problemsOf(error: unknown): FieldProblem[] | null {
    if (!(error instanceof HttpErrorResponse) || error.status !== HTTP_UNPROCESSABLE) {
      return null;
    }
    const body: unknown = error.error;
    if (typeof body !== 'object' || body === null || !('problems' in body)) {
      return null;
    }
    const { problems } = body as { problems: unknown };
    if (!Array.isArray(problems)) {
      return null;
    }
    const readable = problems.filter(
      (problem): problem is FieldProblem =>
        typeof problem === 'object' &&
        problem !== null &&
        typeof (problem as FieldProblem).field === 'string' &&
        typeof (problem as FieldProblem).message === 'string',
    );
    // A refusal that names no input would show the person nothing at all: say it as a failure.
    return readable.length === 0 ? null : readable;
  }

  /**
   * Whether what was typed lets `entry` be removed: its name, whatever the capitals and the
   * spaces around it (a name pasted or typed on a phone is not refused for a stray space or a
   * capital). Removing cannot be undone from the screen, so it still takes typing the name.
   */
  confirmsRemoval(entry: CatalogEntry | null, typed: string): boolean {
    return entry !== null && this.comparable(typed) === this.comparable(entry.name);
  }

  private comparable(text: string): string {
    return text.trim().toLowerCase();
  }

  /** The message to show beside the input called `field`, if there is one. */
  messageFor(problems: readonly FieldProblem[], field: string): string | null {
    return problems.find((problem) => problem.field === field)?.message ?? null;
  }

  /** Whether any problem concerns one of the Jira inputs. */
  involvesJira(problems: readonly FieldProblem[]): boolean {
    return problems.some((problem) => problem.field.startsWith(JIRA_FIELD_PREFIX));
  }

  /** Whether the form holds something other than what it started as: what leaving would lose. */
  isDirty(initial: EntryForm, current: EntryForm): boolean {
    // Both are built by the same code in the same key order, so their JSON is equal exactly when
    // every typed value is.
    return JSON.stringify(initial) !== JSON.stringify(current);
  }

  /** One saved change in a sentence, without the date: who did what to which entry. */
  describeChange(change: ProductChange): string {
    const who = change.editor_name ?? change.editor;
    const what = change.fields.map((field) => CHANGED_INPUT_LABELS.get(field) ?? field).join(', ');
    switch (change.action) {
      case 'added':
        return `${who} added ${change.product_name}`;
      case 'removed':
        return `${who} removed ${change.product_name}`;
      case 'changed':
        return what === ''
          ? `${who} saved ${change.product_name} without changing anything`
          : `${who} changed ${what} of ${change.product_name}`;
    }
  }

  /**
   * How many characters `text` has, counted as the server counts them: not the spaces or line
   * breaks around it (the server trims every text before it counts), and a code point is one, so
   * an emoji is not two. What is shown here and what the server refuses then agree.
   */
  characters(text: string): number {
    return Array.from(text.trim()).length;
  }

  /** The length of `text` against the limit, and how many are too many when it is over. */
  countLabel(text: string): string {
    const count = this.characters(text);
    const label = `${count} / ${MAX_TEXT_CHARS} characters`;
    return count > MAX_TEXT_CHARS ? `${label}, ${count - MAX_TEXT_CHARS} too many` : label;
  }

  /**
   * The texts that are longer than the server accepts, named as it names inputs, so each shows
   * beside its input while the person is still typing and Save can wait. The server still checks
   * the same limit; this only tells the person sooner.
   */
  lengthProblems(form: EntryForm): FieldProblem[] {
    const texts: [string, string][] = [
      [CatalogField.name, form.name],
      [CatalogField.summary, form.summary],
      [CatalogField.description, form.description],
    ];
    if (form.kind === PROJECT_KIND) {
      form.repositories.forEach((repository, index) => {
        texts.push(
          [repositoryField(index, RepositoryPart.name), repository.name],
          [repositoryField(index, RepositoryPart.description), repository.description],
        );
      });
    }
    return texts
      .filter(([, text]) => this.characters(text) > MAX_TEXT_CHARS)
      .map(([field, text]) => ({
        field,
        message: `Too long: ${this.characters(text)} characters, ${this.characters(text) - MAX_TEXT_CHARS} more than the ${MAX_TEXT_CHARS} allowed. Shorten it.`,
      }));
  }

  /**
   * `problems` without the one for `field`, once the person has changed that input: what the
   * server said about the old value no longer applies to the new one, and would otherwise stay on
   * screen (marking the input as wrong) until the next Save.
   */
  withoutProblemOf(problems: readonly FieldProblem[], field: string): FieldProblem[] {
    return problems.filter((problem) => problem.field !== field);
  }

  /**
   * `problems` without those about the list `list` (`jira_projects` or `repositories`) and its
   * items, once an item of it is added or removed: the server names an item by its place in the
   * list, so after the list changes shape each message would sit beside the wrong item.
   */
  withoutProblemsOfList(problems: readonly FieldProblem[], list: string): FieldProblem[] {
    return problems.filter(
      (problem) => problem.field !== list && !problem.field.startsWith(`${list}[`),
    );
  }

  /**
   * `problems` without those about the item at `index` of `list`, and about the list as a whole
   * (which the change may have fixed), once the person has edited that item.
   */
  withoutProblemsOfItem(
    problems: readonly FieldProblem[],
    list: string,
    index: number,
  ): FieldProblem[] {
    return problems.filter(
      (problem) => problem.field !== list && !problem.field.startsWith(`${list}[${index}].`),
    );
  }

  /** The problems that belong to no input the form has, so they are said in the banner instead. */
  unplaced(problems: readonly FieldProblem[]): FieldProblem[] {
    return problems.filter(
      (problem) =>
        !KNOWN_INPUTS.includes(problem.field) &&
        !REPOSITORY_INPUT.test(problem.field) &&
        !BOARD_INPUT.test(problem.field),
    );
  }
}
