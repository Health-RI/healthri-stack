import { Directive } from '@angular/core';

/**
 * The text of a `uiSideNavItem` or `uiSideNavBrand`. In the collapsed rail it is hidden visually
 * but stays the link's accessible name.
 */
@Directive({
  selector: '[uiSideNavLabel]',
  host: { class: 'ui-side-nav__label' },
})
export class SideNavLabel {}
