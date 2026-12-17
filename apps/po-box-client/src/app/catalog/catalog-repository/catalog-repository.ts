import { Component, computed, inject, input, model, output } from '@angular/core';
import { Button, Checkbox, FormField, FormFieldControl, TextField } from '@health-ri/ui';
import { CatalogEditing } from '../../core/catalog-editing.service';
import {
  MAX_TEXT_CHARS,
  repositoryField,
  type FieldProblem,
  type RepositoryForm,
  type RepositoryPartName,
} from '../../core/catalog.model';

/** The inputs of one repository of a project or product: which GitHub repository, and what is read. */
@Component({
  selector: 'pob-catalog-repository',
  imports: [Button, Checkbox, FormField, FormFieldControl, TextField],
  templateUrl: './catalog-repository.html',
  styleUrl: './catalog-repository.scss',
})
export class CatalogRepository {
  private readonly editing = inject(CatalogEditing);

  /** What is typed for this repository. */
  readonly repository = model.required<RepositoryForm>();
  /** Its place in the list, which the server's problems name it by. */
  readonly index = input.required<number>();
  /** A project's repository has an id, name and description of its own; a product's does not. */
  readonly isProject = input.required<boolean>();
  readonly problems = input<readonly FieldProblem[]>([]);
  /** Whether it can be dropped: an entry keeps at least one repository. */
  readonly removable = input.required<boolean>();

  /** Asks to drop this repository from the list. */
  readonly removed = output();

  protected readonly maxChars = MAX_TEXT_CHARS;

  /** How this repository is told apart from the others, once there can be more than one. */
  protected readonly suffix = computed(() => (this.isProject() ? ` ${this.index() + 1}` : ''));

  /** The message to show beside the input for `part` of this repository. */
  protected problem(part: RepositoryPartName): string | null {
    return this.editing.messageFor(this.problems(), repositoryField(this.index(), part));
  }

  protected setText(key: 'id' | 'name' | 'description' | 'repo' | 'paths', event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.repository.update((repository) => ({ ...repository, [key]: value }));
  }

  protected setFlag(key: 'sourceDigest' | 'read', event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.repository.update((repository) => ({ ...repository, [key]: checked }));
  }
}
