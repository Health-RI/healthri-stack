import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Banner, Button, FormField, FormFieldControl, Select, TextField } from '@health-ri/ui';
import { CatalogEditing } from '../../core/catalog-editing.service';
import {
  CatalogField,
  JIRA_HELP_NOTE,
  PRODUCT_KIND,
  PROJECT_KIND,
  MAX_TEXT_CHARS,
  type BoardForm,
  type EntryForm,
  type FieldProblem,
  type ProductKind,
  type RepositoryForm,
} from '../../core/catalog.model';
import { CatalogBoard } from '../catalog-board/catalog-board';
import { CatalogRepository } from '../catalog-repository/catalog-repository';

/** What the Kind input says, and what it says once it can no longer be chosen. */
const KIND_HINT =
  'A repository is one GitHub repository with its own boards. A project covers one or more repositories that share their boards.';
const KIND_LOCKED_HINT =
  'The kind of an existing entry cannot be changed. To have the other kind, add a new one and remove this one.';

/** The inputs that hold plain text on the entry itself. */
type TextKey = 'id' | 'name' | 'summary' | 'description';

/**
 * The form that edits one project or repository: what it is, where its tickets go in Jira, and
 * which GitHub repositories it covers. Nothing is saved until Save is pressed, which emits what is
 * typed; the page saves it and hands back what the server refused as `problems`, each of which is
 * shown beside the input it names. What the values may be is the server's to decide; the form only
 * tells the person early when a text is longer than the server accepts.
 */
@Component({
  selector: 'pob-catalog-form',
  imports: [
    Banner,
    Button,
    FormField,
    FormFieldControl,
    Select,
    TextField,
    CatalogBoard,
    CatalogRepository,
  ],
  templateUrl: './catalog-form.html',
  styleUrl: './catalog-form.scss',
})
export class CatalogForm {
  private readonly editing = inject(CatalogEditing);

  /** What the form starts as; typing again starts from this if a different one is passed in. */
  readonly initial = input.required<EntryForm>();
  /** What the server refused on the last save. */
  readonly problems = input<readonly FieldProblem[]>([]);
  /** A failure that is not about an input, in words. */
  readonly error = input<string | null>(null);
  readonly saving = input(false);
  /**
   * Whether the kind can no longer be chosen. It is fixed once an entry exists: turning a project
   * with several repositories into a repository would leave it with more than a repository can
   * have, and the person's only way out would be to turn it back.
   */
  readonly kindLocked = input(false);

  readonly submitted = output<EntryForm>();
  readonly cancelled = output();

  protected readonly form = linkedSignal<EntryForm>(() => this.initial());

  /** Whether anything typed differs from what the form started as: what leaving would lose. */
  readonly dirty = computed(() => this.editing.isDirty(this.initial(), this.form()));

  protected readonly field = CatalogField;
  protected readonly productKind = PRODUCT_KIND;
  protected readonly projectKind = PROJECT_KIND;
  protected readonly maxChars = MAX_TEXT_CHARS;
  protected readonly jiraNote = JIRA_HELP_NOTE;
  protected readonly isProject = computed(() => this.form().kind === PROJECT_KIND);
  /** The texts over the limit, found as they are typed. */
  private readonly lengthProblems = computed(() => this.editing.lengthProblems(this.form()));
  /**
   * What the server last refused, until the input it concerns is edited: then it no longer applies
   * (and the server names a board or repository by its place in the list, so it must not outlive
   * a change to the list either).
   */
  protected readonly serverProblems = linkedSignal<readonly FieldProblem[]>(() => this.problems());
  /** What to show beside the inputs: what is too long now, then what the server last refused. */
  protected readonly shownProblems = computed(() => [
    ...this.lengthProblems(),
    ...this.serverProblems(),
  ]);
  /** Save waits while any text is too long, so nothing is sent that the server would refuse. */
  protected readonly tooLong = computed(() => this.lengthProblems().length > 0);
  protected readonly unplaced = computed(() => this.editing.unplaced(this.serverProblems()));
  protected readonly jiraFailed = computed(() => this.editing.involvesJira(this.serverProblems()));
  protected readonly kindHint = computed(() => (this.kindLocked() ? KIND_LOCKED_HINT : KIND_HINT));

  protected problem(field: string): string | null {
    return this.editing.messageFor(this.shownProblems(), field);
  }

  protected count(text: string): string {
    return this.editing.countLabel(text);
  }

  protected setText(key: TextKey, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.form.update((form) => ({ ...form, [key]: value }));
    this.serverProblems.update((problems) => this.editing.withoutProblemOf(problems, key));
  }

  protected setBoard(index: number, board: BoardForm): void {
    this.serverProblems.update((problems) =>
      this.editing.withoutProblemsOfItem(problems, CatalogField.jiraProjects, index),
    );
    this.form.update((form) => ({
      ...form,
      boards: form.boards.map((current, at) => (at === index ? board : current)),
    }));
  }

  protected addBoard(): void {
    this.dropProblemsOf(CatalogField.jiraProjects);
    this.form.update((form) => ({ ...form, boards: [...form.boards, this.editing.blankBoard()] }));
  }

  protected removeBoard(index: number): void {
    this.dropProblemsOf(CatalogField.jiraProjects);
    this.form.update((form) => ({
      ...form,
      boards: form.boards.filter((_, at) => at !== index),
    }));
  }

  protected setKind(event: Event): void {
    // Only the two options exist, so anything else is not a choice the person made.
    const chosen = (event.target as HTMLSelectElement).value;
    const kind: ProductKind = chosen === PROJECT_KIND ? PROJECT_KIND : PRODUCT_KIND;
    this.dropProblemsOf(CatalogField.repositories);
    this.form.update((form) => ({ ...form, kind }));
  }

  protected setRepository(index: number, repository: RepositoryForm): void {
    this.serverProblems.update((problems) =>
      this.editing.withoutProblemsOfItem(problems, CatalogField.repositories, index),
    );
    this.form.update((form) => ({
      ...form,
      repositories: form.repositories.map((current, at) => (at === index ? repository : current)),
    }));
  }

  protected addRepository(): void {
    this.dropProblemsOf(CatalogField.repositories);
    this.form.update((form) => ({
      ...form,
      repositories: [...form.repositories, this.editing.blankRepository()],
    }));
  }

  protected removeRepository(index: number): void {
    this.dropProblemsOf(CatalogField.repositories);
    this.form.update((form) => ({
      ...form,
      repositories: form.repositories.filter((_, at) => at !== index),
    }));
  }

  /** The server's problems about `list` and its items, once the list has changed shape. */
  private dropProblemsOf(list: string): void {
    this.serverProblems.update((problems) => this.editing.withoutProblemsOfList(problems, list));
  }

  protected submit(): void {
    if (this.tooLong()) {
      return;
    }
    this.submitted.emit(this.form());
  }
}
