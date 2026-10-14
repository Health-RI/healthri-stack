# Dropdown

Text or URL input with a styled suggestion popup (`<ui-dropdown>`), used for value autocomplete such as the search builder's filter rows.

Inputs: `value` (required), `suggestions` (string list, default empty), `type` (`text` or `url`), `ariaLabel`. Output: `valueChange` on typing or picking.

```html
<ui-dropdown
  type="url"
  ariaLabel="Theme"
  [value]="theme()"
  [suggestions]="themeSuggestions()"
  (valueChange)="onTheme($event)"
/>
```

- It is presentational only. The consumer fetches, debounces and decides when to ask for suggestions.
- Keyboard: ArrowUp/ArrowDown move the highlight, Enter picks, Escape closes (ARIA combobox pattern; options are not individually focusable).
- Popup: `color-surface` on `color-border`, `radius-sm`, `shadow-popover`, max height 12rem; the active option uses `color-surface-muted`.
- Do not replace it with a native `<datalist>`: no browser lets page CSS colour a datalist popup, which produced white-on-white suggestions in dark mode.
