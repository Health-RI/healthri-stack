import {
  Component,
  type ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';
import { Button, FormField, FormFieldControl, TextField } from '@health-ri/ui';
import { CatalogEditing } from '../../core/catalog-editing.service';
import { PROJECT_KIND, type CatalogEntry } from '../../core/catalog.model';

/**
 * Asks, in the page, whether to remove a project or repository, and says what that does: the
 * conversations stored in people's browsers for it will no longer open, and tickets already created
 * in Jira are not affected. It is a native modal `<dialog>` (focus stays inside it and the page
 * behind is inert), not `window.confirm`. It is open while `entry` holds something; Cancel and
 * Escape close it and say so with `cancelled`. Remove stays off, and does nothing if it is reached
 * anyway, until the person has typed the name of what is removed exactly; it then says `confirmed`
 * and leaves closing the dialog to the page, which clears `entry`.
 */
@Component({
  selector: 'pob-catalog-remove-dialog',
  imports: [Button, FormField, FormFieldControl, TextField],
  templateUrl: './catalog-remove-dialog.html',
  styleUrl: './catalog-remove-dialog.scss',
})
export class CatalogRemoveDialog {
  private readonly editing = inject(CatalogEditing);

  /** What would be removed; the dialog is open while this is set. */
  readonly entry = input<CatalogEntry | null>(null);

  readonly confirmed = output();
  readonly cancelled = output();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** What the entry is called in a sentence: a project, or a repository. */
  protected readonly kindLabel = computed(() =>
    this.entry()?.kind === PROJECT_KIND ? 'project' : 'repository',
  );

  /** What is typed to confirm; starts empty again for each entry the dialog is opened for. */
  protected readonly typed = linkedSignal<string>(() => {
    this.entry();
    return '';
  });

  /** Whether what is typed is the name, exactly. */
  protected readonly matches = computed(() =>
    this.editing.confirmsRemoval(this.entry(), this.typed()),
  );

  constructor() {
    afterRenderEffect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.entry() !== null) {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  /** The dialog closed while something was still to be removed: Cancel, or Escape. */
  protected onClose(): void {
    if (this.entry() !== null) {
      this.cancelled.emit();
    }
  }

  protected setTyped(event: Event): void {
    this.typed.set((event.target as HTMLInputElement).value);
  }

  /** Says it is confirmed, but only for the exact name: the button being off is not the only guard. */
  protected confirm(): void {
    if (this.matches()) {
      this.confirmed.emit();
    }
  }

  protected cancel(): void {
    this.dialog().nativeElement.close();
  }
}
