import { Directive } from '@angular/core';

/**
 * Applies this workspace's shared `.field`/`.field-select` look (`@health-ri/theme`'s
 * `_forms.scss` — the latter swaps in a themed dropdown-arrow icon in place of the browser's own)
 * to a native `<select>` — an attribute-selector directive, not a wrapping component, so
 * `multiple`, `(change)`, and however its `<option>`s are rendered (a plain `@for`, or per-option
 * `[selected]` to dodge same-pass-render ordering — see `property-field.html`) stay exactly as
 * they were.
 */
@Directive({
  selector: 'select[uiSelect]',
  host: { class: 'field field-select' },
})
export class Select {}
