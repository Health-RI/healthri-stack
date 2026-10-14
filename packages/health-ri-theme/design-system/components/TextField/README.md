# TextField

Shared look for native text inputs and textareas: the `.field` class, applied with the `uiTextField` directive.

```html
<label for="title">Title</label>
<input id="title" uiTextField type="text" [value]="title()" (input)="onTitle($event)" />
```

- Edge `color-border-control` (3:1 on every surface), background `color-surface`, text `color-text`, `radius-sm`, padding `0.4rem 0.5rem`.
- Sets `font-family: inherit` and `font-size-md` / `line-height-md` explicitly, because native controls do not inherit the page font.
- Disabled matches the button: `opacity: 0.6`, `cursor: not-allowed`.
- Never re-set `padding`, `border` or `border-radius` on a `uiTextField` control from page CSS: a page selector outranks `.field` and silently breaks it.
- Every control needs a real label; when the design shows none, use a `.visually-hidden` `<label>`.
