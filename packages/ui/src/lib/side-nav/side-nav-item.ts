import { Directive, inject } from '@angular/core';
import { SideNav } from './side-nav';

/**
 * One entry of a `<ui-side-nav>`: the app's own `<a>` (with `href` or `routerLink`), holding an
 * icon (an inline `<svg aria-hidden="true">` or an `<img alt="">`) and a `[uiSideNavLabel]`.
 *
 * The current entry is the one with `aria-current="page"`, which the app sets
 * (`routerLinkActive` with `ariaCurrentWhenActive="page"`, or the attribute itself); the look
 * follows the attribute, so the state is never shown by color alone or out of step with what a
 * screen reader hears. Following an entry closes the narrow-screen overlay.
 */
@Directive({
  selector: 'a[uiSideNavItem]',
  host: {
    class: 'ui-side-nav__item',
    '(click)': 'onClick()',
  },
})
export class SideNavItem {
  private readonly sideNav = inject(SideNav, { optional: true });

  protected onClick(): void {
    this.sideNav?.close();
  }
}
