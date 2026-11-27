import { Component, input } from '@angular/core';

/**
 * A group of `uiSideNavItem` links inside a `<ui-side-nav>`, e.g. the main record types and then
 * the supporting ones. A group after another is set off by a rule. With a `heading` it is a
 * labelled `role="group"`, so a screen reader names the group on entering it; the collapsed rail
 * hides the heading visually and keeps it as that name.
 *
 * Its look is in `SideNav`'s stylesheet, which styles everything inside the menu.
 */
@Component({
  selector: 'ui-side-nav-group',
  templateUrl: './side-nav-group.html',
  host: {
    class: 'ui-side-nav__group',
    '[attr.role]': 'heading() ? "group" : null',
    '[attr.aria-labelledby]': 'heading() ? headingId : null',
  },
})
export class SideNavGroup {
  /** The group's title, e.g. "Supporting"; none for the first, main group. */
  readonly heading = input<string | null>(null);

  protected readonly headingId = `ui-side-nav-group-${crypto.randomUUID()}`;
}
