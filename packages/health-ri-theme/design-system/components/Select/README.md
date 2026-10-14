# Select

Native `<select>` with the `.field` look plus a token-coloured chevron: `.field .field-select`, applied with the `uiSelect` directive.

```html
<select uiSelect id="type" (change)="onType($event)">
  …
</select>
```

- `appearance: none`; the chevron is two gradient triangles in `currentcolor`, so it follows the text colour in both themes (an SVG data URI could not).
- `padding-right: 2rem` makes room for the chevron. Never override it from a page.
- A `multiple` select drops the chevron and its padding.
