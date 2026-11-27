import {
  Component,
  ElementRef,
  ViewEncapsulation,
  afterRenderEffect,
  input,
  model,
  viewChild,
} from '@angular/core';
import { escapeIsForDialogAbove } from '../dialog-escape';

/** The words the menu speaks; the app's to word. */
export interface SideNavLabels {
  /** The accessible name of the navigation landmark, e.g. "Main navigation". */
  readonly navigation: string;
  /** The wide-screen button that narrows the menu to its icons, e.g. "Collapse menu". */
  readonly collapse: string;
  /** The same button while the menu shows only icons, e.g. "Expand menu". */
  readonly expand: string;
  /** The narrow-screen button that closes the overlay, e.g. "Close menu". */
  readonly close: string;
}

/**
 * The workspace's side menu, ported from fairdata-form's sidebar: a brand on top, then groups of
 * links, each an icon and a label, the current one marked with `aria-current="page"`.
 *
 * - On a wide screen it is a full-height column beside the page. `collapsed` narrows it to a rail
 *   of icons; the labels stay in the accessibility tree (visually hidden, not removed), so a link
 *   keeps its name.
 * - Below the breakpoint it leaves the layout and slides in over a backdrop when `open`. Open, it is
 *   a modal dialog: focus moves to its close button, Tab stays inside, Escape or the backdrop
 *   closes it, and focus goes back to whatever opened it. Following a link closes it too.
 *
 * Only the shell is a component. Everything inside is the app's own markup with marker directives,
 * so a link stays a real `<a>` (with `routerLink`, a middle click, "open in new tab"):
 * `a[uiSideNavItem]` for an entry, `[uiSideNavLabel]` for its text, `[uiSideNavBrand]` for the
 * logo link, `<ui-side-nav-group heading="…">` for a titled group, and `button[uiSideNavToggle]`
 * for the app's own menu button that opens the overlay. The library has no router: the app marks
 * the current entry itself (`routerLinkActive` with `ariaCurrentWhenActive="page"`), and the look
 * follows that attribute.
 *
 * Its styles are not encapsulated (`ViewEncapsulation.None`), because they style that projected
 * markup; every selector is under this component's own BEM block, `ui-side-nav`.
 *
 * Purely presentational: whether the rail is collapsed, and remembering it between visits, is the
 * app's (`collapsed` is a model it can bind and store); which entries exist is the app's too.
 */
@Component({
  selector: 'ui-side-nav',
  templateUrl: './side-nav.html',
  styleUrl: './side-nav.scss',
  encapsulation: ViewEncapsulation.None,
  host: {
    class: 'ui-side-nav',
    '[class.ui-side-nav--collapsed]': 'collapsed()',
    '[class.ui-side-nav--open]': 'open()',
    '(document:keydown.escape)': 'onEscape($event)',
    '(window:resize)': 'onResize()',
  },
})
export class SideNav {
  readonly labels = input.required<SideNavLabels>();
  /** Wide screens: only the icons show. Ignored below the breakpoint. */
  readonly collapsed = model(false);
  /** Narrow screens: the overlay is open. Ignored on a wide screen, where the menu always shows. */
  readonly open = model(false);

  /** The id of the menu's panel, for a toggle button's `aria-controls`. */
  readonly panelId = `ui-side-nav-${crypto.randomUUID()}`;

  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly closeButton = viewChild.required<ElementRef<HTMLButtonElement>>('closeButton');

  /** What had focus before the overlay opened, to give it back on close. */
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
        this.closeButton().nativeElement.focus();
      } else {
        this.restoreFocus();
      }
    });
  }

  protected toggleCollapsed(): void {
    this.collapsed.update((collapsed) => !collapsed);
  }

  /** Closes the overlay; for the close button, the backdrop and a followed link. */
  close(): void {
    this.open.set(false);
  }

  /** Escape closes the overlay, unless something inside it (a dropdown) already handled the key. */
  protected onEscape(event: Event): void {
    if (
      this.open() &&
      !event.defaultPrevented &&
      !escapeIsForDialogAbove(event, this.panel().nativeElement)
    ) {
      event.preventDefault();
      this.close();
    }
  }

  /** Keeps Tab inside the open overlay: focus leaving it goes back to its close button. */
  protected onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (this.open() && next instanceof Node && !this.panel().nativeElement.contains(next)) {
      this.closeButton().nativeElement.focus();
    }
  }

  /** Grown past the breakpoint while the overlay was open: there is no overlay any more. */
  protected onResize(): void {
    if (this.open() && getComputedStyle(this.panel().nativeElement).position !== 'fixed') {
      this.close();
    }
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
