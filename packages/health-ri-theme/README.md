# health-ri-theme

Health-RI's default visual theme for this workspace's Angular client apps — colors, typography,
and a handful of reusable UI primitives (buttons, form controls, banners, badges, content
blocks), built so another party can adapt it to their own brand without touching any component
code.

Health-RI's own colors and typeface here were read directly off <https://www.health-ri.nl> and
<https://catalogus.healthdata.nl> (real computed styles, not a guess): a deep navy for
header/footer-style surfaces, a slightly lighter blue for filled buttons, a mid blue for
links/outline buttons, a gold/amber accent, and `Lato` as the typeface. The distinctive dot-grid
motif in Health-RI's own logo isn't reproduced here — only an original CSS accent inspired by it —
since that logo image itself isn't this package's to redistribute.

## Using it in an app

1. Add this package's `src` directory as a Sass include path, in that app's `project.json` build
   target:

   ```json
   "options": {
     "stylePreprocessorOptions": {
       "includePaths": ["packages/health-ri-theme/src"]
     }
   }
   ```

2. In the app's own `styles.scss`:

   ```scss
   @use 'health-ri-theme';
   ```

3. Load the `Lato` web font in the app's `index.html` `<head>` (this package doesn't bundle a
   font file or `@import` one itself, so it stays usable regardless of a consumer's own build
   setup — every color/shape token still works without it, just falling back to the system sans
   font stack):

   ```html
   <link rel="preconnect" href="https://fonts.googleapis.com" />
   <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
   <link
     href="https://fonts.googleapis.com/css2?family=Lato:wght@400;700&display=swap"
     rel="stylesheet"
   />
   ```

## Dark mode

The theme ships a dark palette that follows the OS setting (`prefers-color-scheme: dark`). An
explicit `data-theme="light"` or `data-theme="dark"` on `<html>` forces either one, e.g. for a
future in-app toggle. It's the same tokens with different values (the `dark-palette` mixin in
`src/_tokens.scss`), so a consumer that overrides tokens for its own brand should also override
the dark values it cares about, inside the same two selectors.

## Adapting this to a different brand

Two ways, depending on how much you want to change:

- **Easiest — override the tokens.** Every color, the font stack, and the corner-radius scale are
  CSS custom properties defined in `src/_tokens.scss`, not Sass variables — so redeclaring them
  in your own app's stylesheet, _after_ `@use 'health-ri-theme';`, overrides them with no Sass
  tooling and no changes to this package at all:

  ```scss
  @use 'health-ri-theme';

  :root {
    --color-primary: #1a3a2e;
    --color-accent: #2f7a4f;
    --font-family-base: 'Inter', sans-serif;
  }
  ```

  This is enough to reskin every component that already uses `.btn`/`.field`/`.banner`/`.badge`
  or reads these tokens directly.

- **Deeper — fork the package.** For structural changes (different corner-radius language,
  different button padding/shape, a second font), copy this directory to your own package with
  the same file names (`health-ri-theme.scss` plus its partials) and point each app's
  `includePaths` at your copy instead. This package intentionally has no build step and no
  compile-time `@use ... with (...)` configuration — the token-override path above covers the
  common case with less machinery to maintain; forking is the honest answer for anything beyond
  that.

## What's here

| File                   | Contents                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_tokens.scss`         | Every adaptable value, as `:root` custom properties: colors, font stacks, the type scale (`--font-size-*` paired with `--line-height-*`), radii, and shadows. The only file where literal colors and sizes may appear — the workspace's `stylelint` target enforces this for every other SCSS file, and rejects a `var(--…)` that names a token this file (or the app's `_app-tokens.scss`) doesn't define. |
| `_base.scss`           | Box-sizing reset, body/heading/link defaults, the global `:focus-visible` double ring, and the `.visually-hidden` utility.                                                                                                                                                                                                                                                                                  |
| `_buttons.scss`        | `.btn`, `.btn--primary`, `.btn--outline` — pill-shaped, bold.                                                                                                                                                                                                                                                                                                                                               |
| `_forms.scss`          | `.field` (inputs/selects/textareas), `.field-select` (a themed dropdown arrow, added on top of `.field`), `.field-checkbox` — see `@health-ri/ui`'s `TextField`/`Select`/`Checkbox` directives, which apply these.                                                                                                                                                                                          |
| `_banners.scss`        | `.banner`, `.banner--danger`, `.banner--success`.                                                                                                                                                                                                                                                                                                                                                           |
| `_badges.scss`         | `.badge` — small inline status pill (e.g. "latest", "abstract").                                                                                                                                                                                                                                                                                                                                            |
| `_content.scss`        | Recurring page content: `.code-block` (read-only Turtle/SPARQL output), `.meta-list` (a two-column metadata `<dl>`), `.data-table` (listing tables), `.callout` (a muted, neutral status box), `.sidebar-layout` (a narrow sidebar beside the main content, stacked below the wide breakpoint).                                                                                                             |
| `_breakpoints.scss`    | Shared layout breakpoint(s) as Sass variables (`$wide`), in `rem`. Emits no CSS and isn't `@forward`ed; a component uses it with `@use 'breakpoints';`.                                                                                                                                                                                                                                                     |
| `health-ri-theme.scss` | Public entry point — `@forward`s the above.                                                                                                                                                                                                                                                                                                                                                                 |

## Design system artifact

This theme is also published as a browsable design system on claude.ai
(<https://claude.ai/artifact/TGGobUXLB1ALGQpyGb5NMT>): tokens in both palettes, the type scale,
every primitive with a preview and guidelines, and a brand book. Designers browse it, and Claude
reads it when making slides, mockups or pages in Health-RI's style.

It is generated, not hand-maintained, by a deterministic script (no AI involved):

```
pnpm nx run health-ri-theme:design-system    # writes dist/design-system/project/
```

- **Values come from code only.** `scripts/build-design-system.mjs` compiles `_tokens.scss` with
  Sass (so the dark palette is resolved exactly as the apps get it), reads `_breakpoints.scss`,
  and compiles the theme's partials plus `@health-ri/ui`'s dropdown and the FAIR Data Point
  header into the previews' `bundle.css`.
- **Prose lives in `design-system/`**: the brand book (`README.md`), each component's guidelines
  and static HTML preview, the cover, and `token-notes.json` with a usage note per token. The
  build fails when the two drift: a new token with no note, a note for a removed token, or a
  custom property in no known family. Add or update the note in the same change as the token.
- **Publishing is a separate step.** The output is the artifact's `project/` folder minus its
  index (`design-system.json`, which the artifact owns). Publishing needs the Artifact tool, which
  exists only inside a Claude session: run the target, then ask Claude to "publish
  dist/design-system to the Health-RI design system artifact". Edits made on the artifact page
  itself are overwritten by the next publish, so change the sources here instead.
