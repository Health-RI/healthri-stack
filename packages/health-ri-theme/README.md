# Health-RI theme

The look of every Health-RI app: its colours, its typeface, and the basic styles for buttons, form
fields, messages, labels and tables. It works in light and dark mode, and another organisation can
give the apps its own brand by changing a handful of colours, without touching any app.

The package is called `health-ri-theme` and is pure styling (Sass and CSS), with no code.

## What it looks like

The colours and typeface are Health-RI's own, measured on [health-ri.nl](https://www.health-ri.nl)
and [catalogus.healthdata.nl](https://catalogus.healthdata.nl):

| Role                       | Colour         |
| -------------------------- | -------------- |
| Header and footer          | Deep navy      |
| Filled buttons             | A lighter blue |
| Links and outlined buttons | A mid blue     |
| Highlights                 | Gold           |
| Typeface                   | Lato           |

Health-RI's dotted logo is not part of the theme: the logo is not this package's to hand out. The
theme has a small accent inspired by it instead.

The whole theme is also published as a browsable design system: every colour in both modes, the
text sizes, each component with a preview and guidelines, and a brand book. See
[The design system page](#the-design-system-page) below.

## What's in it

| Part         | What it styles                                                                                                                   | File                |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **Tokens**   | Every value you might want to change: colours, fonts, text sizes, rounded corners, shadows.                                      | `_tokens.scss`      |
| **Base**     | The page itself: text, headings, links, and the visible ring around whatever has keyboard focus.                                 | `_base.scss`        |
| **Buttons**  | Rounded, bold buttons, filled or outlined.                                                                                       | `_buttons.scss`     |
| **Forms**    | Text fields, selects (with a themed arrow) and checkboxes.                                                                       | `_forms.scss`       |
| **Messages** | A coloured message across the page: red for an error, green for a success.                                                       | `_banners.scss`     |
| **Labels**   | A small status pill beside a name, such as "latest".                                                                             | `_badges.scss`      |
| **Content**  | Blocks that recur on pages: a code box, a two-column list of facts, a table of results, a muted note, and a page with a sidebar. | `_content.scss`     |
| **Widths**   | The screen width at which a sidebar moves below the content.                                                                     | `_breakpoints.scss` |

The UI components (`packages/ui`) apply these styles for you; an app rarely uses the class names
directly.

## Using it in an app

1. Let the app find the theme: add its folder to the app's Sass include paths, in the build target
   of the app's `project.json`:

   ```json
   "options": {
     "stylePreprocessorOptions": {
       "includePaths": ["packages/health-ri-theme/src"]
     }
   }
   ```

2. Load it in the app's `styles.scss`:

   ```scss
   @use 'health-ri-theme';
   ```

3. Load the Lato font in the app's `index.html`. The theme doesn't bring a font of its own, so it
   works with any build setup; without Lato, text falls back to the system font and everything
   else still works.

   ```html
   <link rel="preconnect" href="https://fonts.googleapis.com" />
   <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
   <link
     href="https://fonts.googleapis.com/css2?family=Lato:wght@400;700&display=swap"
     rel="stylesheet"
   />
   ```

## Dark mode

The theme follows the light or dark setting of the computer. To force one, put
`data-theme="light"` or `data-theme="dark"` on the page's `<html>` element (ready for a switch in
the app later).

Dark mode is the same set of tokens with other values. If you change colours for your own brand,
change the dark values you care about as well.

## Giving the apps another brand

**Change the tokens** (the usual way). Every colour, the font and the corner rounding are CSS
custom properties in `_tokens.scss`. Declare new values in the app's own stylesheet, after loading
the theme, and every button, field, message and label follows. No Sass tooling and no change to
this package are needed:

```scss
@use 'health-ri-theme';

:root {
  --color-primary: #1a3a2e;
  --color-accent: #2f7a4f;
  --font-family-base: 'Inter', sans-serif;
}
```

**Copy the package** for anything bigger, such as a different button shape or a second font. Copy
this folder to a package of your own with the same file names, and point each app's include path
at your copy. There is deliberately no build step or configuration layer: changing tokens covers
the usual case, and a copy is the honest answer for the rest.

## The design system page

The theme is published as a design system on claude.ai:
<https://claude.ai/artifact/TGGobUXLB1ALGQpyGb5NMT>. Designers browse it, and Claude reads it when
it makes slides, mock-ups or pages in Health-RI's style.

Nobody edits that page by hand. A script builds it from this package, the same way every time (no
AI involved):

```
pnpm nx run health-ri-theme:design-system    # writes dist/design-system/project/
```

- **Values come from the code.** The script compiles the tokens with Sass, so the dark colours are
  exactly what the apps get. The component previews use the theme itself, plus the Dropdown from
  the UI components and the FAIR Data Point's header.
- **Words come from `design-system/`**: the brand book (its `README.md`), each component's
  guidelines and preview, the cover, and a note per token in `token-notes.json`. The build fails
  when they drift apart: a new token without a note, a note for a token that's gone, or a token
  that fits no known group. Write the note in the same change as the token.
- **Publishing is a separate step**, and needs Claude: run the target, then ask Claude to "publish
  dist/design-system to the Health-RI design system artifact". The page keeps its own index file
  (`design-system.json`). Anything edited on the page itself is lost at the next publish, so change
  the sources here.

## Details for maintainers

- **Literal colours and sizes live only in `_tokens.scss`.** Every other stylesheet in the
  workspace uses the tokens; the `stylelint` target enforces this.
- **Text sizes come in pairs**: each `--font-size-*` has a matching `--line-height-*`.
- **Class names**, for when you style something the UI components don't cover: `.btn`,
  `.btn--primary`, `.btn--outline`; `.field`, `.field-select`, `.field-checkbox`; `.banner`,
  `.banner--danger`, `.banner--success`; `.badge`; `.code-block`, `.meta-list`, `.data-table`,
  `.callout`, `.sidebar-layout`; and `.visually-hidden` for text only a screen reader reads.
- **`health-ri-theme.scss` is the entry point**: it passes on (`@forward`) every file above except
  the breakpoints.
- **The breakpoint is a Sass variable** (`$wide`, in `rem`). `_breakpoints.scss` produces no CSS
  and isn't part of the entry file; a stylesheet that needs it uses `@use 'breakpoints';`.
- **No `package.json`.** The theme is loaded through Sass, not imported from code, so it has a
  hand-written `project.json` and nothing else.
