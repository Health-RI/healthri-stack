import { Directive } from '@angular/core';

/**
 * The logo at the top of a `<ui-side-nav>`, usually the app's own link home: an `<img>` with its
 * `alt`, and the app's name in a `[uiSideNavLabel]`, which the collapsed rail hides.
 */
@Directive({
  selector: '[uiSideNavBrand]',
  host: { class: 'ui-side-nav__brand' },
})
export class SideNavBrand {}
