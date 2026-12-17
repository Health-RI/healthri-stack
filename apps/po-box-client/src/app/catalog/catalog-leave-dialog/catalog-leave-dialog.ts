import { Component, input, output } from '@angular/core';
import { Button } from '@health-ri/ui';
import { ModalDialog } from '../../core/modal-dialog';

/**
 * Asks, in the page, whether to leave the edit form with changes that are not saved. It is a
 * native modal `<dialog>` (focus stays inside it and the page behind is inert), not
 * `window.confirm`. It is open while `open` is true. Keep editing (and Escape) says `stay`; Leave
 * without saving says `leave`. Either way the page decides what follows and closes the dialog.
 */
@Component({
  selector: 'pob-catalog-leave-dialog',
  imports: [Button, ModalDialog],
  templateUrl: './catalog-leave-dialog.html',
  styleUrl: './catalog-leave-dialog.scss',
})
export class CatalogLeaveDialog {
  /** Whether the question is being asked. */
  readonly open = input(false);

  readonly stay = output();
  readonly leave = output();

  /** The dialog closed while the question was still open: Escape. */
  protected onClose(): void {
    if (this.open()) {
      this.stay.emit();
    }
  }
}
