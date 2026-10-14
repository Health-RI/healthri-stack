# Button

Pill-shaped bold button with two fills: `primary` (filled `color-accent`) and `outline` (`color-link` border and text).

In Angular apply it with the `uiButton` directive on a native `<button>` or `<a>`; it adds `.btn` plus `.btn--primary` or `.btn--outline` from its `variant` input (default `primary`). The element keeps its native semantics: form submission, `routerLink`, open-in-new-tab.

```html
<button uiButton type="submit">Save resource</button>
<a uiButton variant="outline" routerLink="/resources">Cancel</a>
```

- Shape: `radius-pill`, padding `0.5rem 1.25rem`, `font-weight-bold`, `font-size-md` / `line-height-md`.
- Hover/focus: primary darkens to `color-primary-dark`; outline fills with `color-surface-muted`. The colour transition (0.15s) is switched off under `prefers-reduced-motion`.
- Disabled: `opacity: 0.6`, `cursor: not-allowed`.
- Use one primary button per form or view, for the action the page exists for. Use outline for secondary actions and cancel.
- Only two variants exist. Add a third to `_buttons.scss` and the directive's `ButtonVariant` type when a real need appears, never per page.
- On the navy header, the outline button is re-inked with `color-text-on-primary` (see Header).
