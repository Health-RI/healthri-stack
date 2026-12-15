import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Banner, Button, FormField, FormFieldControl, Select, TextField } from '@health-ri/ui';
import { CatalogEditing } from '../../core/catalog-editing.service';
import {
  CatalogField,
  JIRA_HELP_NOTE,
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

/** The inputs that hold plain text on the entry itself. */
type TextKey = 'id' | 'name' | 'summary' | 'description';

/**
 * The form that edits one project or repository: what it is, where its tickets go in Jira, and
 * which GitHub repositories it covers. Nothing is saved until Save is pressed, which emits what is
 * typed; the page saves it and hands back what the server refused as `problems`, each of which is
 * shown beside the input it names. What the values may be is the server's to decide, so the form
 * checks nothing itself.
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

  readonly submitted = output<EntryForm>();
  readonly cancelled = output();

  protected readonly form = linkedSignal<EntryForm>(() => this.initial());

  /** Whether anything typed differs from what the form started as: what leaving would lose. */
  readonly dirty = computed(() => this.editing.isDirty(this.initial(), this.form()));

  protected readonly field = CatalogField;
  protected readonly maxChars = MAX_TEXT_CHARS;
  protected readonly jiraNote = JIRA_HELP_NOTE;
  protected readonly isProject = computed(() => this.form().kind === PROJECT_KIND);
  /** The texts over the limit, found as they are typed. */
  private readonly lengthProblems = computed(() => this.editing.lengthProblems(this.form()));
  /** What to show beside the inputs: what is too long now, then what the server last refused. */
  protected readonly shownProblems = computed(() => [...this.lengthProblems(), ...this.problems()]);
  /** Save waits while any text is too long, so nothing is sent that the server would refuse. */
  protected readonly tooLong = computed(() => this.lengthProblems().length > 0);
  protected readonly unplaced = computed(() => this.editing.unplaced(this.problems()));
  protected readonly jiraFailed = computed(() => this.editing.involvesJira(this.problems()));

  protected problem(field: string): string | null {
    return this.editing.messageFor(this.shownProblems(), field);
  }

  protected count(text: string): string {
    return this.editing.countLabel(text);
  }

  protected setText(key: TextKey, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.form.update((form) => ({ ...form, [key]: value }));
  }

  protected setBoard(index: number, board: BoardForm): void {
    this.form.update((form) => ({
      ...form,
      boards: form.boards.map((current, at) => (at === index ? board : current)),
    }));
  }

  protected addBoard(): void {
    this.form.update((form) => ({ ...form, boards: [...form.boards, this.editing.blankBoard()] }));
  }

  protected removeBoard(index: number): void {
    this.form.update((form) => ({
      ...form,
      boards: form.boards.filter((_, at) => at !== index),
    }));
  }

  protected setKind(event: Event): void {
    const kind = (event.target as HTMLSelectElement).value as ProductKind;
    this.form.update((form) => ({ ...form, kind }));
  }

  protected setRepository(index: number, repository: RepositoryForm): void {
    this.form.update((form) => ({
      ...form,
      repositories: form.repositories.map((current, at) => (at === index ? repository : current)),
    }));
  }

  protected addRepository(): void {
    this.form.update((form) => ({
      ...form,
      repositories: [...form.repositories, this.editing.blankRepository()],
    }));
  }

  protected removeRepository(index: number): void {
    this.form.update((form) => ({
      ...form,
      repositories: form.repositories.filter((_, at) => at !== index),
    }));
  }

  protected submit(): void {
    if (this.tooLong()) {
      return;
    }
    this.submitted.emit(this.form());
  }
}
