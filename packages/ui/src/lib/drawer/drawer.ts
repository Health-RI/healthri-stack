import {
  Component,
  type ElementRef,
  type Signal,
  afterRenderEffect,
  computed,
  inject,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';

/** How the user asked to close the drawer. */
export type DrawerDismissReason = 'close-button' | 'escape' | 'backdrop';

/** `wide` makes room for a form with its own section index beside it. */
export type DrawerSize = 'default' | 'wide';

/** The words of the drawer's own chrome; the app's to word. */
export interface DrawerLabels {
  /** The accessible name of the close button, e.g. "Close". */
  readonly close: string;
  /** Shown while `loading`, e.g. "Loading…". */
  readonly loading: string;
}

/** How far each nested drawer is inset, so the one behind it shows. */
const NESTED_INSET_REM = 1.5;

/**
 * A panel that slides in from the inline end over the page, for editing a related record; ported
 * from fairdata-form's subform drawer (`subform-drawer.js`, `_drawer.scss`). Built on a native
 * `<dialog>` opened with `showModal()`, so the browser keeps focus inside it, makes the page behind
 * it inert, and gives focus back to whatever opened it on close.
 *
 * Purely presentational: the title, the body (projected) and the footer's actions (projected with
 * `uiDrawerFooter`) are the consumer's, and so is whether it is open (`open`, two-way).
 *
 * Every way of dismissing it (its close button, Escape, a click on the backdrop) emits `dismiss`
 * with the reason. With `closeOnDismiss` (the default) it also closes; without it, the consumer
 * decides, which is how a drawer holding an unsaved draft asks first instead of losing it.
 *
 * Drawers stack: one opened while another is open lies over it, inset by 1.5rem per level so the
 * one behind stays in sight, and only the topmost dims the page. The level is counted from the
 * drawers it is declared inside, or set with `depth` when they are siblings.
 */
@Component({
  selector: 'ui-drawer',
  templateUrl: './drawer.html',
  styleUrl: './drawer.scss',
  host: { '[style.--drawer-inset]': 'inset()' },
})
export class Drawer {
  /** The drawer's heading. Not `title`: that would also become a native tooltip on the element. */
  readonly heading = input.required<string>();
  readonly labels = input.required<DrawerLabels>();
  readonly open = model(false);
  readonly closeOnDismiss = input(true);
  readonly size = input<DrawerSize>('default');
  /** Shows a spinner in place of the body, e.g. while the record is fetched. */
  readonly loading = input(false);
  /** The stacking level; by default one more than the drawer this one is declared in. */
  readonly depth = input<number | null>(null);

  readonly dismiss = output<DrawerDismissReason>();

  private readonly parent = inject(Drawer, { optional: true, skipSelf: true });
  readonly level: Signal<number> = computed(
    () => this.depth() ?? (this.parent ? this.parent.level() + 1 : 0),
  );
  protected readonly inset = computed(() => `${this.level() * NESTED_INSET_REM}rem`);

  /** Where the current mouse press began, to tell a backdrop click from a drag that ended there. */
  private pressTarget: EventTarget | null = null;

  protected readonly titleId = `ui-drawer-${crypto.randomUUID()}-title`;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');

  /** The element the body scrolls in, e.g. for a `SectionIndex`'s `scrollRoot`. */
  readonly scrollContainer = computed(() => this.body().nativeElement);

  constructor() {
    afterRenderEffect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open()) {
        if (!dialog.open) {
          dialog.showModal();
        }
      } else if (dialog.open) {
        dialog.close();
      }
    });
  }

  /** Escape: the browser would close the dialog itself; the drawer decides instead. */
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.requestDismiss('escape');
  }

  /** The browser closed the dialog anyway (it may force a repeated Escape); follow it. */
  protected onNativeClose(): void {
    if (this.open()) {
      this.dismiss.emit('escape');
      this.open.set(false);
    }
  }

  /**
   * The panel fills the dialog, so a click on the dialog element itself is a click on its
   * backdrop.
   */
  protected onDialogClick(event: MouseEvent): void {
    // A click is a backdrop click only if the press began on the backdrop too: selecting text in
    // a field and releasing over the backdrop is not a dismissal, and would lose the draft.
    const pressedOnBackdrop = this.pressTarget === event.currentTarget;
    this.pressTarget = null;
    if (pressedOnBackdrop && event.target === event.currentTarget) {
      this.requestDismiss('backdrop');
    }
  }

  protected onDialogMousedown(event: MouseEvent): void {
    this.pressTarget = event.target;
  }

  protected requestDismiss(reason: DrawerDismissReason): void {
    this.dismiss.emit(reason);
    if (this.closeOnDismiss()) {
      this.open.set(false);
    }
  }
}
