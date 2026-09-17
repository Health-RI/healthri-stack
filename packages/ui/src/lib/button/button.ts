import { Directive, input } from '@angular/core';

export type ButtonVariant = 'primary' | 'outline';

/**
 * Applies this workspace's shared `.btn`/`.btn--primary`/`.btn--outline` look (defined once in
 * `@health-ri/theme`'s `_buttons.scss`) to a real `<button>` or `<a>` via a typed `variant` input,
 * instead of every call site hand-toggling BEM modifier classes itself. An attribute-selector
 * directive, not a component wrapping one — a `<button>`/`<a>` keeps its own native semantics
 * (form submission, `routerLink` navigation, right-click "open in new tab") with no extra host
 * element in between.
 */
@Directive({
  selector: 'button[uiButton], a[uiButton]',
  host: {
    class: 'btn',
    '[class.btn--primary]': 'variant() === "primary"',
    '[class.btn--outline]': 'variant() === "outline"',
  },
})
export class Button {
  readonly variant = input<ButtonVariant>('primary');
}
