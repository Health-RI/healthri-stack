# Banner

Bordered status message for validation and form feedback: `.banner` with `.banner--danger` or `.banner--success`.

```html
<div class="banner banner--danger" role="alert">
  <p>The resource does not conform to its schema.</p>
  <ul>
    …
  </ul>
</div>
```

- Danger: `color-danger-text` on `color-danger-bg`, border `color-danger-border`. Success uses the matching `color-success-*` trio.
- `radius-md`, padding `0.75rem 1rem`, `margin-bottom: 1rem`; a nested `<ul>` lists individual findings.
- Use `role="alert"` for errors and `role="status"` for confirmations. Always state the outcome in words; colour alone does not tell danger from success.
- For neutral information use Callout instead.
