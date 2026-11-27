import { Component, ElementRef, afterRenderEffect, input, output, viewChild } from '@angular/core';
import { escapeIsForDialogAbove } from '../dialog-escape';

/**
 * What the panel holds: nothing selected yet (the projected empty state), a selection being
 * fetched, or the selection's content.
 */
export type DetailPanelState = 'empty' | 'loading' | 'loaded';

/** The words of the panel; the app's to word. */
export interface DetailPanelLabels {
  /** The wide-screen close button, an icon named by this, e.g. "Close". */
  readonly close: string;
  /** The narrow-screen button that leaves the full-screen panel, shown as text, e.g. "Back to the list". */
  readonly back: string;
  /** Announced while the selection loads, e.g. "Loading…". */
  readonly loading: string;
}

/**
 * The detail side of a list/detail split view, ported from fairdata-form's detail panel: the
 * selected item's content beside its list.
 *
 * - On a wide screen it sits beside the list and pushes it narrower, as fairdata-form's push mode
 *   does from its `xl` up (its overlay mode between `lg` and `xl` has no counterpart: this theme
 *   has one breakpoint). Put it last in a flex row with the list; `--ui-detail-panel-width` sets its
 *   width and `--ui-detail-panel-top` the height of a sticky header it should stay below.
 * - Below the breakpoint it takes the whole screen, with a Back button instead of the close icon.
 *   Opening it there moves focus to that button, since the list is hidden behind it.
 *
 * Closing (the button, or Escape anywhere on the page unless something else handled it) emits
 * `dismiss`, the name `Drawer` and `Toast` use too; focus then goes back to what had it when the panel opened, the list row. Whether
 * closing hides the panel or keeps it open on its empty state (fairdata-form's `close` and
 * `reset` behaviours) is the consumer's, as are the selection and what it loads: the panel only
 * shows `open` and `state`.
 *
 * Content: the default slot is the selection's content, and an element with the attribute
 * `uiDetailPanelEmpty` is what shows while nothing is selected (a plain content-projection
 * selector, no directive to import). `heading` names the selection in the panel's bar, as an
 * `<h2>`. While `loading` the content is covered by a spinner and the panel is `aria-busy`.
 */
@Component({
  selector: 'ui-detail-panel',
  templateUrl: './detail-panel.html',
  styleUrl: './detail-panel.scss',
  host: {
    '[class.ui-detail-panel--open]': 'open()',
    '(document:keydown.escape)': 'onEscape($event)',
  },
})
export class DetailPanel {
  readonly open = input(false);
  readonly state = input<DetailPanelState>('empty');
  /** The accessible name of the panel's region, e.g. "Selected agent". */
  readonly ariaLabel = input.required<string>();
  /** The selection's name, shown in the bar beside the close button; none while empty, say. */
  readonly heading = input<string | null>(null);
  readonly labels = input.required<DetailPanelLabels>();

  /** The user asked to close the panel: its button, or Escape. */
  readonly dismiss = output();

  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly backButton = viewChild.required<ElementRef<HTMLButtonElement>>('backButton');

  /** What had focus when the panel opened, to give it back on close. */
  private returnFocus: HTMLElement | null = null;
  private wasOpen = false;

  constructor() {
    afterRenderEffect(() => {
      const open = this.open();
      if (open === this.wasOpen) {
        return;
      }
      this.wasOpen = open;
      if (open) {
        this.returnFocus = activeElement();
        if (this.takesWholeScreen()) {
          this.backButton().nativeElement.focus();
        }
      } else {
        this.restoreFocus();
      }
    });
  }

  protected onEscape(event: Event): void {
    if (
      this.open() &&
      !event.defaultPrevented &&
      !escapeIsForDialogAbove(event, this.panel().nativeElement)
    ) {
      event.preventDefault();
      this.dismiss.emit();
    }
  }

  /** Below the breakpoint the panel is fixed over the whole screen; beside the list it is not. */
  private takesWholeScreen(): boolean {
    return getComputedStyle(this.panel().nativeElement).position === 'fixed';
  }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    const focused = activeElement();
    const focusWasInside =
      focused === null || focused === document.body || this.panel().nativeElement.contains(focused);
    if (target?.isConnected && focusWasInside) {
      target.focus();
    }
  }
}

function activeElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}
