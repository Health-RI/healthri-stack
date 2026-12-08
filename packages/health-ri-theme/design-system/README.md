Health-RI's interface system for the FAIR Data Point and federated catalog apps: health-data infrastructure that should read as calm, trustworthy and precise. A deep navy frame, one blue for action, an amber accent used sparingly, Lato throughout, and pill-shaped buttons.

## Content fundamentals

- Write plain, specific English in sentence case: "Create schema", "Compare versions", "View resources for this schema".
- Buttons and links start with a verb and say exactly what happens: "Log in", "Log out", "Remove".
- Loading states name the thing being loaded and end in an ellipsis character: "Loading SHACL shape…", "Searching…".
- Errors say what failed, without apology: "Unable to load the RDF document." Confirmations state the result: "This resource conforms to the schema."
- Use the domain's terms of art as researchers and data stewards know them: resource, catalog, dataset, distribution, schema, SHACL shape, target class, SPARQL query. Keep RDF terms such as `sh:NodeShape` or `dcat:Dataset` in code style.
- Back links use a leading « : "« All resources", "« All versions".
- No emoji, no exclamation marks, no marketing tone.
- Status badges are lowercase in markup and rendered uppercase by `.badge`: "latest", "abstract".

## Colour

- Use `color-primary` (navy) only as the background of the app header and similar frame surfaces. It stays navy in dark mode. Never use it as a text colour; headings use `color-heading`, hovered links use `color-link-hover`.
- Set body copy in `color-text` on `color-surface`; secondary text in `color-text-muted`.
- `color-accent` fills the primary button. `color-link` colours links and outline buttons.
- `color-highlight` (amber) is for fills and boundaries only: the active nav underline and the dot-grid brand mark. At 1.89:1 on white it is never text on a light surface; on navy it reaches 8.96:1.
- `color-surface-muted` sets off code blocks, callouts and hover states; `color-surface-alt` is the badge fill.
- `color-border` is decorative (table rules, frames, 1.43:1 on white). A form control's edge uses `color-border-control`, which meets 3:1 on every surface.
- Danger and success each come as a trio (`-bg`, `-border`, `-text`) for banners. Every message also states its result in words, because the two are told apart by hue.
- Mix a translucent tint at the point of use from an existing token, for example `color-mix(in srgb, var(--color-danger-border) 12%, transparent)`. Do not add one-off tint tokens.
- Need a colour the tokens lack? Add a token named for its role, not its hue, with a measured value for both themes.

## Dark mode

Dark mode follows the OS (`prefers-color-scheme: dark`); `data-theme="light"` or `"dark"` on `<html>` forces either one. It is purely a token override, so components never carry their own dark rules: read the right semantic token and it follows. `color-primary`, `color-highlight` and `color-text-on-primary` keep their light values. Every pair is measured against WCAG AA in both palettes.

## Typography

- One family, Lato (400 and 700), loaded from Google Fonts, with the fallback stack in `font-family-base`. Code uses `font-family-mono`.
- Use only the four-step scale: `font-size-xs` / `-sm` / `-md` / `-lg`, each always paired with the same step's `line-height-*` (the `text-xs` … `text-lg` styles). Body text is `text-md`, 16px.
- Never set a root `font-size`, so `1rem` stays the user's browser setting and everything scales with it.
- Bold is `font-weight-bold` (700): headings, buttons, badges, metadata labels, the active nav link.
- Headings use `color-heading` and bold at the browser's default sizes; the source defines no heading scale.
- Native form controls don't inherit the page font. `.field` sets it; a hand-styled `<button>` needs `font: inherit`.

## Shape, depth and spacing

- Radii: `radius-pill` for buttons and badges (the signature shape), `radius-sm` for fields, code blocks, callouts and popovers, `radius-md` for banners. All radii are in rem so they scale with text.
- Depth is used once: `shadow-popover` for the dropdown's suggestion list. Everything else separates with borders and muted fills.
- There is no spacing scale in the source. Components use rem paddings (`0.4rem 0.5rem` fields, `0.5rem 1.25rem` buttons, `0.75rem 1rem` banners and callouts, `1rem` code blocks); page layout uses `rem` gaps in flex and grid.
- One shared breakpoint, `breakpoint-wide` (60rem), for a main column plus a sidebar. Never add a one-off width.

## States and motion

- Focus: one global `:focus-visible` double ring, `shadow-focus` (inner `color-surface`, outer `color-text`), so it keeps 3:1 on both white pages and the navy header. A transparent 2px outline keeps it visible in forced-colours mode. Never remove or restyle it per component; for a visually hidden focusable element, draw the ring on its visible container.
- Disabled buttons and fields: `opacity: 0.6`, `cursor: not-allowed`.
- Motion is limited to 0.15s colour transitions on buttons, plus, in an app, short motion that says something just happened or is still happening: a new item fading in (about 0.2s, opacity and a few pixels of movement), a highlight that fades once, a waiting indicator. Nothing moves for decoration. Every animation and transition has a `prefers-reduced-motion: reduce` opt-out next to it, and what it says is also said in words.
- Never use `alert()`, `confirm()` or `prompt()`; show a Banner or inline message.

## Iconography and brand mark

- There is no icon set. Interfaces use words, the CSS chevron on selects, and the « character for back links.
- The Health-RI logo is not part of this system and must not be redrawn. Apps identify themselves with the app name set in the `brand` style beside the dot-grid mark (`.header__brand-mark`): amber `color-highlight` dots on a 0.4rem pitch, an original accent inspired by the logo.

## Components

The primitives are CSS classes in `@health-ri/theme`, applied in Angular through `@health-ri/ui` attribute directives on native elements (`uiButton`, `uiTextField`, `uiSelect`, `uiCheckbox`) plus one real component, `<ui-dropdown>`. Previews here are static renditions of that markup styled by `components/bundle.css`.

- Actions: Button.
- Forms: TextField, Select, Checkbox, Dropdown.
- Feedback: Banner, Badge.
- Content: Callout, CodeBlock, MetaList, DataTable.
- Navigation: Header.

Page stylesheets hold layout only (spacing, grid areas, column widths) and read tokens; they never re-declare a look the theme already provides. When the same look appears on a second page, move it into the theme.

## Using it in code

- In an Angular app: add `packages/health-ri-theme/src` to `stylePreprocessorOptions.includePaths`, `@use 'health-ri-theme';` in `styles.scss`, and load Lato in `index.html`.
- Tokens keep their source names as CSS custom properties: `var(--color-link)`, `var(--font-size-md)`, `var(--radius-pill)`.
- To reskin for another party, redeclare the custom properties on `:root` after the theme, including the dark values inside the same two selectors. Fork the package only for structural changes.
