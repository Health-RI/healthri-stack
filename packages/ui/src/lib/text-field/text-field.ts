import { Directive } from '@angular/core';

/**
 * Applies this workspace's shared `.field` look (`@health-ri/theme`'s `_forms.scss`) to a native
 * `<input>` or `<textarea>` — an attribute-selector directive, not a wrapping component, so the
 * element stays exactly what it was: still a real `<input type="url">`/`<textarea>` participating
 * in native constraint validation (e.g. a `<form>`'s `reportValidity()`), with every existing
 * `[value]`/`(input)`/`[attr.aria-label]` binding untouched.
 */
@Directive({
  selector: 'input[uiTextField], textarea[uiTextField]',
  host: { class: 'field' },
})
export class TextField {}
