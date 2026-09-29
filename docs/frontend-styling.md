# Frontend styling: lessons learned

What worked, what broke, and what to enforce when styling an Angular + Nx workspace that has a
shared Sass theme package, a component library, and possibly an embedded non-Angular widget
(e.g. a React custom element). These practices come from a real restyle and hold up well. The
examples use generic names; substitute your own theme package and prefix.

## 1. Decide where a style belongs, before writing it

From most shared to least:

1. **Theme tokens** (`_tokens.scss`): a _value_ more than one place should agree on, such as a
   color, font size, radius, shadow or spacing step. Retheming should be a token change and
   nothing else.
2. **Theme classes** (`_buttons.scss`, `_forms.scss`, `_base.scss`): framework-agnostic classes
   (`.btn`, `.field`) and global element defaults. Keep them as pure Sass so they stay usable
   outside Angular, by an embedded React widget for example.
3. **Component library**: a reusable Angular primitive, either
   - a marker directive that applies a theme class to a real native element (`<button uiButton>`),
     which keeps native semantics and accessibility, or
   - a real component when it needs its own template (a card and its slots, dialog
     content/actions).

   The second time the same markup and styling show up in two places, move them here.

4. **A page's own `.scss`**: layout for that one page only (grid areas, a hero's composition). It
   _reads_ tokens and never defines them.

Before writing CSS for a button, input or card-like surface, check whether a primitive already
does it.

## 2. Tokens: rules worth enforcing mechanically

- **Components read only `var(--…)` custom properties.** Never a hex or `rgb()` literal, and never
  a Sass color variable. This is what turns dark mode into a token override instead of a hunt
  through component SCSS.
- **Semantic names, not hue names**: `--color-primary`, `--color-on-surface`, `--color-danger`, not
  `--color-purple`. A new token is named for how it's used.
- **Generate shades from one map.** A Sass mixin takes a `role → base color` map and emits every
  shade (`-accent`, `-light`, `-extra-light`, `-translucent`, `-dark`, …) as custom properties.
  Changing a brand color is then one map entry, and a dark palette is a second map through the
  same mixin. Round the channels after `color.adjust`, because it can return percentage channels
  that look odd in devtools.
- **Mix translucency and glows at the point of use**, e.g.
  `color-mix(in srgb, var(--color-accent) 40%, transparent)`, instead of adding one-off `rgba()`
  tokens.
- **Use the scales** (spacing, radius, type, shadow) before inventing an in-between value. If a
  design genuinely needs a new step, add it to the scale.
- **Pair every font size with its line height**: wherever `font-size: var(--font-size-X)` is set,
  also set `line-height: var(--line-height-X)`. The ratios are tuned per step.

### Enforce it with stylelint, not code review

Put `stylelint-config-standard-scss` behind a `stylelint` Nx target (configured once in
`nx.json`'s `targetDefaults`, cached, with the config file as an input) and run it in CI.

```js
const COLOR_LITERAL_FUNCTIONS = [
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
];

export default {
  extends: ['stylelint-config-standard-scss'],
  rules: {
    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': COLOR_LITERAL_FUNCTIONS,
    // Only token font sizes outside the token files.
    'declaration-property-value-allowed-list': {
      'font-size': ['/^var\\(--font-size-[a-z]+\\)$/', 'inherit'],
    },
    // Unitless line heights only.
    'declaration-property-unit-allowed-list': { 'line-height': [] },
    // BEM class names (`block__element--modifier`); the standard kebab-case pattern rejects them.
    'selector-class-pattern': [
      '^[a-z][a-z0-9]*(-[a-z0-9]+)*(__[a-z0-9]+(-[a-z0-9]+)*)?(--[a-z0-9]+(-[a-z0-9]+)*)?$',
    ],
    // Angular's view-encapsulation escape hatch.
    'selector-pseudo-element-no-unknown': [true, { ignorePseudoElements: ['ng-deep'] }],
    // Generated components start with an empty .scss.
    'no-empty-source': null,
  },
  overrides: [
    {
      // The only files where literal colors and sizes may live.
      files: ['packages/<theme>/src/_tokens.scss', 'packages/<theme>/src/_hues.scss'],
      rules: {
        'color-no-hex': null,
        'color-named': null,
        'function-disallowed-list': null,
        'declaration-property-value-allowed-list': null,
      },
    },
  ],
};
```

Don't silence a hit with a disable comment; add or reuse a token instead. SVG illustrations are
artwork, not UI, and can be exempt. One gotcha: the standard config requires a blank line before a
comment inside a rule block, so expect that to flag hand-written SCSS the first time.

## 3. Units: use the browser's 16px root

- **Don't set a root `font-size`.** The old `html { font-size: 62.5% }` trick (so `1rem` = 10px)
  shrinks everything else on the page that assumes a 16px rem, such as third-party widgets and
  embedded components. It also fights users' browser minimum-font-size settings. Leave the root
  alone, so `1rem` is 16px or whatever the user chose.
- **`rem`** for type, spacing, radii and layout widths, so everything follows the user's own font
  size setting and not just page zoom.
- **`px`** for fine details that shouldn't grow with text: borders, shadow offsets and blur, the
  focus ring, `text-decoration-thickness`.
- **Unitless line heights.** A `rem` or `px` line height is inherited as a fixed length, so nested
  text at another size gets a wrong one. A ratio scales with each element's own font size.
- **Media queries in `rem` or `em`.** There, `rem` always means the browser's _initial_ font size,
  so `(width >= 48rem)` is 768px by default and moves with the user's setting. Pick one or two
  breakpoints and reuse them everywhere.
- **Form controls don't inherit `font-size`.** `<button>`, `<input>` and `<textarea>` get the
  browser's own ~13px. Every control-styling class must set `font-size` explicitly.
- **Headings step down one size on phones** (below the main breakpoint), defined once in the
  base styles, so pages don't re-set heading sizes.

## 4. Accessibility is part of the design

- **Contrast: WCAG AA.** 4.5:1 for body text, and 3:1 for large text (≥24px, or ≥18.66px bold) and
  for UI boundaries such as a field's edge or a focus ring. **Measure real pairs** from the built
  tokens rather than trusting intuition, and keep a table of the pairs in use with their ratios.
  Common findings:
  - White text on a mid-lightness brand color (a typical purple, blue or orange) often fails.
  - Bright orange fails as text at almost any lightness, so use it only for fills and boundaries.
  - A light accent fill usually passes with **dark** (navy) text, not white.
  - Add dedicated shades rather than one-off colors: a `-deep` shade (the lightest one white text
    passes on, for text-bearing surfaces and gradients) and a `-text` shade (dark enough to read as
    normal-size text on the page surface). If a fix changes the brand look, flag it to the design
    owner.
- **Focus stays visible.** A control that removes `outline` must replace it, for example with a
  double ring that keeps 3:1 against both light and brand-colored backgrounds:

  ```scss
  --shadow-focus: 0 0 0 2px var(--color-surface), 0 0 0 4px var(--color-on-surface);

  .btn:focus-visible {
    box-shadow: var(--shadow-focus);
  }
  ```

- **Motion gets an opt-out.** Every transition or transform needs
  `@media (prefers-reduced-motion: reduce)` that drops it, hover lifts included.
- **Keep labels.** A design that shows only a placeholder still keeps a real `<label>`, visually
  hidden with a `.visually-hidden` utility.

## 5. Dark mode is a token override

Keep a `[data-theme='dark']` block in the tokens file from day one, with at least
`color-scheme: dark` so native controls and scrollbars follow. Designing dark mode then means:

- filling in `--color-*` overrides in that block, and
- feeding the shade mixin a dark-tuned hue map,

never touching component SCSS. Decide the switching mechanism (attribute toggle,
`prefers-color-scheme`, a persisted preference) explicitly, because it's a product decision.

## 6. Phone first, always checked at two widths

Check every visual change at a phone width (390×844) **and** a desktop width (1280×900). This
matters most if the web app is also wrapped as a native app. Reuse the existing breakpoint rather
than adding a one-off width.

## 7. Styling an embedded non-Angular widget

When the page embeds a React (or other) component as a custom element:

- **Prefer light DOM** when the widget library measures its DOM (graph and canvas libraries such as
  react-flow can't measure across a shadow boundary). The host page's theme tokens and `.btn`
  classes are then already in scope, so the widget can use the same visual language without
  importing the theme itself.
- **Scope every rule under one root class** (`.my-editor …`). In light DOM its stylesheet is
  global and must not leak into the host page.
- **Theme the third-party library through its own CSS variables** (react-flow's `--xy-*`) instead
  of overriding its classes wherever a variable exists.
- **Read only the host's tokens**, and run the same stylelint rules over the widget's SCSS, so it
  re-themes with the app, dark mode included.
- **Encode categories consistently**: if items have types, give each type one accent color, shared
  by the item itself and the toolbar button that creates it.
- **Keep what the e2e specs rely on**: fixed item sizes that fit the placement grid, a toolbar
  outside the canvas, and stable labels, placeholders and ids. Restyle around them.

Widgets that take plain color strings (a map SDK's circle or marker colors, a chart library)
can't read `var(--…)`. Resolve the token at runtime with
`getComputedStyle(document.documentElement).getPropertyValue('--color-…')`, so they still follow
the theme.

## 8. Page-level patterns that paid off

- **Frame previews as the end user sees them.** For an "emulator" or preview of a mobile
  experience, a phone-shaped frame component around the real content, at a real phone width, reads
  far better than the content floating in a desktop page.
  - Make any behavior the frame needs (e.g. a chat list filling the frame's height, with its input
    bar docked at the bottom) an opt-in input, so the real page keeps its own layout.
- **Share styles between two views of the same thing** (a full page and a sidebar panel) with one
  Sass partial `@use`d by both components. Angular scopes a copy to each.
- **Size variants with a custom property**, e.g. `--device-height` or `--map-height` set by the
  host, instead of variant classes.
- **Give an "alternative input" a single source of truth.** When a visual picker (such as a map)
  sits next to text inputs for the same value, both read and write one signal in the store. The
  inputs bind `[value]` to it, and the picker emits into the same setter the form uses.
- **Degrade visibly and deterministically.** A widget that needs an external service (an API key,
  a remote script) should, when it's not configured, show a short note explaining why and never
  touch the network. Load its script lazily, only on the page that needs it, and give a rejected
  key and a failed load their own messages.

## 9. Storybook as the component workbench

- **Stories live next to each component** and load the theme exactly as the app does (a
  `preview.scss` plus the same `stylePreprocessorOptions.includePaths`).
- **Add a toolbar "Theme" switch** that sets `data-theme` on `<html>`, so every variant can be seen
  in both themes at once.
- **A new component or variant gets a story in the same change**, with an "all variants" story
  showing every variant, size and state together.
- **`@storybook/angular` needs Angular's webpack builder.** It still runs on
  `@angular-devkit/build-angular`, even when the app itself builds with esbuild (`@angular/build`).
  Keep both on the same Angular version.
- **Delete what the generator adds.** `nx g @nx/angular:storybook-configuration` also generates
  stories for spec test-host components and empty stub stories; delete them.
- **Disable telemetry** (`core.disableTelemetry` in `.storybook/main.ts`).
- **Build Storybook in CI** (`build-storybook`) so a broken story fails the PR.
- **Test every story without a Storybook server.** For a React widget, use portable stories
  (`composeStories` plus `Story.run()` in Vitest or Jest). That renders every story and runs each
  `play` function, so an interaction story is a real test and new stories are picked up
  automatically.

## 10. Look at it: verify in a real browser

SCSS diffs don't show whether something looks right. Configure the Playwright MCP server
(`@playwright/mcp`) so an agent (or you) can drive a real headless browser:

1. Serve the app.
2. Resize to 1280×900, navigate, and take a full-page screenshot. Repeat at 390×844.
3. For dark mode, run `document.documentElement.dataset.theme = 'dark'`, then screenshot again.
4. To check a computed value (a font size, a resolved token, a contrast pair), evaluate
   `getComputedStyle(...)` instead of eyeballing it.
5. Screenshot before and after the change and compare them.

Setup notes:

- **Pin `@playwright/mcp`** to a release built on the same Playwright minor as `@playwright/test`,
  so both use the one installed Chromium. Check with
  `npm view @playwright/mcp@<version> dependencies.playwright`.
- **Cloud or root containers** that can't download browsers need
  `PLAYWRIGHT_MCP_EXECUTABLE_PATH=<preinstalled chromium>` and `PLAYWRIGHT_MCP_SANDBOX=false`
  (Chromium's sandbox refuses to run as root). Set these as environment variables rather than in
  the committed MCP config.
- **Gitignore MCP output**: screenshots and snapshots should never be committed.
- **Wait out transitions**: if a control transitions `box-shadow`, wait ~0.2s before
  screenshotting its focus state.

## 11. Screenshot regression tests

Commit baseline screenshots of key pages at both widths, and compare against them in CI with a
dedicated Playwright config and Nx target (`e2e-visual`).

- **Baselines are only comparable from the exact same browser build and fonts.** Run the suite
  only inside the official Playwright Docker image, pinned by tag **and** digest to the same
  version as `@playwright/test`, never on a bare runner or a laptop. Font rendering alone fails
  them.
- **A deliberate visual change regenerates its baselines in that image**, committed with the
  change so the PR diff shows before and after:

  ```sh
  docker run --rm --network host -v "$PWD:/work" -w /work \
    mcr.microsoft.com/playwright:<version>-noble \
    node node_modules/@playwright/test/cli.js test \
    --config <e2e-project>/playwright.visual.config.mts --update-snapshots
  ```

  (`--network host` reuses the dev server on the host. On macOS or Windows, take the `*-actual.png`
  files from a failing CI run's uploaded artifact instead.)

- **Look at every changed baseline before committing.** An unexpected change on a page the PR
  didn't touch is exactly what the suite exists to catch.
- **Screenshot signed-in pages without a backend.** Seed the auth library's session into storage
  with `page.addInitScript`, and answer API calls with fixed data via `page.route`. The rendering
  is real, only the data is fixed, and behavior against the real API stays the e2e specs' job.
- **Remove sources of nondeterminism:**
  - Move the mouse away (`page.mouse.move(0, 0)`) after a click, so no hover state lands in the
    baseline.
  - Wait until all images are `complete`.
  - Keep external services (maps, embeds) unconfigured in the test environment, so they render
    their deterministic placeholder.
- **When bumping `@playwright/test`**, bump the image tag and digest to match, then regenerate all
  baselines once.

## 12. Working from mockups

Ask for the actual mockup image rather than a verbal description. Use an aesthetic-direction aid
(for example a frontend-design agent plugin) for composition and hierarchy, but express the result
_through_ the tokens, never around them. Keep a written list of what the mockups show that isn't
built yet, and update it as items land.
