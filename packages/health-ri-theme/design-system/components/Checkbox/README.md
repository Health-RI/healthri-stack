# Checkbox

Native checkbox tinted with the brand accent: `.field-checkbox` (`accent-color: color-accent`), applied with the `uiCheckbox` directive.

```html
<label
  ><input uiCheckbox type="checkbox" [checked]="includeChildren()" /> Include child catalogs</label
>
```

- Native rendering follows the page's `color-scheme`, so it works in dark mode without extra rules.
- Always wrap it in, or point it to, a visible label.
