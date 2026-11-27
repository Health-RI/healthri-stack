import { Directive, input } from '@angular/core';
import type { SideNav } from './side-nav';

/**
 * The app's own menu button (in its header) that opens a `<ui-side-nav>` as an overlay on a narrow
 * screen: `<button [uiSideNavToggle]="nav" aria-label="Open menu">`, with `nav` a template
 * reference to the menu. It wires `aria-expanded` and `aria-controls`, and is hidden on a
 * wide screen, where the menu always shows. Its words and look stay the app's (`uiButton`, an
 * icon).
 */
@Directive({
  selector: 'button[uiSideNavToggle]',
  host: {
    class: 'ui-side-nav-toggle',
    type: 'button',
    '[attr.aria-expanded]': 'uiSideNavToggle().open()',
    '[attr.aria-controls]': 'uiSideNavToggle().panelId',
    '(click)': 'onClick()',
  },
})
export class SideNavToggle {
  readonly uiSideNavToggle = input.required<SideNav>();

  protected onClick(): void {
    this.uiSideNavToggle().open.update((open) => !open);
  }
}
