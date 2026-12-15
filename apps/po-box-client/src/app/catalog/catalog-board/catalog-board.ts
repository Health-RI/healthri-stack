import { Component, computed, inject, input, model, output } from '@angular/core';
import { Button, FormField, FormFieldControl, TextField } from '@health-ri/ui';
import { CatalogEditing } from '../../core/catalog-editing.service';
import {
  boardField,
  type BoardForm,
  type BoardPartName,
  type FieldProblem,
} from '../../core/catalog.model';

/**
 * The input of one board of a project or repository: the key of its Jira project. The company
 * calls a Jira project a board. An entry can list several; the epic a Product Owner picks decides
 * which one a ticket goes to. Which issue types a board takes is not asked: every Jira project in
 * use has the same four.
 */
@Component({
  selector: 'pob-catalog-board',
  imports: [Button, FormField, FormFieldControl, TextField],
  templateUrl: './catalog-board.html',
  styleUrl: './catalog-board.scss',
})
export class CatalogBoard {
  private readonly editing = inject(CatalogEditing);

  /** What is typed for this board. */
  readonly board = model.required<BoardForm>();
  /** Its place in the list, which the server's problems name it by. */
  readonly index = input.required<number>();
  /** Whether it can be dropped: an entry keeps at least one board. */
  readonly removable = input.required<boolean>();
  readonly problems = input<readonly FieldProblem[]>([]);

  /** Asks to drop this board from the list. */
  readonly removed = output();

  /** How this board is told apart from the others, once there can be more than one. */
  protected readonly suffix = computed(() => (this.removable() ? ` ${this.index() + 1}` : ''));

  /** The message to show beside the input for `part` of this board. */
  protected problem(part: BoardPartName): string | null {
    return this.editing.messageFor(this.problems(), boardField(this.index(), part));
  }

  protected setProjectKey(event: Event): void {
    const projectKey = (event.target as HTMLInputElement).value;
    this.board.update((board) => ({ ...board, projectKey }));
  }
}
