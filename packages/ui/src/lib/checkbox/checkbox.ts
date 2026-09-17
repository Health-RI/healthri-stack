import { Directive } from '@angular/core';

/**
 * Applies this workspace's shared `.field-checkbox` look (an `accent-color` matching the theme,
 * `@health-ri/theme`'s `_forms.scss`) to a native `<input type="checkbox">` — an attribute-
 * selector directive, so `[checked]`/`(change)` bindings stay exactly as they were.
 */
@Directive({
  selector: 'input[type=checkbox][uiCheckbox]',
  host: { class: 'field-checkbox' },
})
export class Checkbox {}
