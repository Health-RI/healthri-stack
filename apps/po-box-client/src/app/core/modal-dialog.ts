import { Directive, ElementRef, afterRenderEffect, inject, input } from '@angular/core';

/**
 * Opens and closes the native modal `<dialog>` it is on as `pobModalOpen` says: `showModal()` when
 * it becomes true (focus stays inside and the page behind is inert), `close()` when it becomes
 * false. What the dialog says and does when the person dismisses it (Escape fires `close`) stays
 * with the component that owns it.
 */
@Directive({ selector: 'dialog[pobModalOpen]' })
export class ModalDialog {
  readonly pobModalOpen = input.required<boolean>();

  constructor() {
    const dialog = inject<ElementRef<HTMLDialogElement>>(ElementRef).nativeElement;
    afterRenderEffect(() => {
      if (this.pobModalOpen()) {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }
}
