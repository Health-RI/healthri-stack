---
name: angular-keycloak-app
description: Conventions for Angular client apps in this Nx monorepo, including how they authenticate against Keycloak. Use when adding, scaffolding, or modifying an Angular app under apps/*-client, or when wiring a new app to Keycloak.
---

# Angular client apps in this monorepo

Each full-stack product in this repo is a pair: `apps/<name>-client` (Angular) talking
to `apps/<name>-server` (Rust). This skill covers the Angular half.

## Scaffolding a new client app

Use the Nx generator, not `ng new` or hand-written files:

```
pnpm nx g @nx/angular:app apps/<name>-client --standalone=true --routing=true \
  --style=scss --e2eTestRunner=none --unitTestRunner=jest --linter=eslint \
  --bundler=esbuild --ssr=false --no-interactive
```

After generating, copy the Keycloak wiring from an existing client app
(`apps/metadata-point-client` or `apps/federated-catalog-client`) rather than reinventing it:

- `src/environments/environment.ts` + `environment.development.ts` — set `keycloak.clientId`
  to the new app's Keycloak client ID and `apiBaseUrl` to its paired Rust server's URL.
  (`metadata-point-client` is the exception: it has no environment files and loads
  `config.json` at start instead, so one container image serves every environment. See
  `docs/deployment/metadata-point-containers.md`.)
- `public/silent-check-sso.html` — copy verbatim.
- `src/app/app.config.ts` — copy the `provideKeycloak`/`includeBearerTokenInterceptor` block.
- In `project.json`, add a `fileReplacements` entry under `build.configurations.development`
  swapping in `environment.development.ts`, and if serving alongside other client apps
  locally, set a unique `serve.options.port` (4200–4203 are already taken).
- Register the new client in `tools/docker/keycloak/healthri-realm.json`: a `clients` entry
  with a matching `clientId`, `redirectUris` for its dev port, and an `oidc-audience-mapper`
  protocol mapper so its access tokens carry the right `aud` claim (Keycloak does not include
  a client's own ID in `aud` by default).

## Code style

Enforced by `eslint.angular.config.mjs` at the repo root (imported by every client app's own
`eslint.config.mjs` — see CLAUDE.md's "Engineering philosophy" for the full rationale):

- One file per concern: `.ts`/`.html`/`.scss`, never `template:`/`styles:` inline.
- `standalone: true` is **omitted**, not written explicitly — it's been Angular's default since
  well before this workspace's pinned v22, and `@angular-eslint/prefer-standalone` only flags an
  explicit `standalone: false`, never the field's absence, so there's nothing to gain from
  writing it. (This reverses older guidance that said to write it explicitly; don't follow that
  if you see it elsewhere.)
- `imports: [...]` lists only what's actually used (`RouterOutlet`, not `RouterModule`, if
  that's all the template needs).
- Each `apps/*-client` project uses its own short, domain-specific selector prefix instead of
  the generic Angular default `app` — e.g. `mdp` for `metadata-point-client`, `fc` for
  `federated-catalog-client`. `'app'` is never used by any app in this workspace. The shared
  `eslint.angular.config.mjs` exports a function, not a plain config array, taking an options
  object — each app's own `eslint.config.mjs` calls it with that app's prefix
  (`...angularConfig({ prefix: 'mdp' })`), so a new app's prefix is scoped to that one call site, never
  added to a shared list every other app's lint run would also see (see AGENTS.md's
  "Configuration scoping" note for why that distinction matters). Also set the same value in
  that project's `project.json` (`"prefix"`) so Nx's own generators default to it. Every one of
  that app's component selectors then starts with it (`mdp-header`, not `app-header`) —
  including the root component and its tag in `index.html` (note that `index.html` is plain
  static HTML, not an Angular template, so its root tag needs a real closing tag,
  `<mdp-root></mdp-root>`, not a self-closing one, even though every _Angular_ template should
  self-close a childless element the same as below).
- `@if`/`@for` block syntax only; the legacy `*ngIf`/`*ngFor` structural directives are
  lint errors.
- Self-closing tags for childless elements in Angular templates: `<mdp-header />`, not
  `<mdp-header></mdp-header>`.
- No `window.alert()`/`confirm()`/`prompt()` — surface errors and confirmations with
  `@health-ri/ui`'s `<ui-banner>` (`variant="danger"` is the default, `"success"` for a saved
  state), never an alert and never a per-app copy of a banner component. Its content is
  projected: `<ui-banner>Unable to load this resource.</ui-banner>`.
- No magic strings or numbers: a literal that names a protocol/semantic value — an HTTP media
  type, a header name, a role string, a status code — belongs in a small named mapping/constant
  next to the concern it belongs to, not inlined at each call site. See
  `core/rdf-media-type.ts`'s `RdfMediaType` (e.g. `RdfMediaType.turtle` for the `Accept` header
  every RDF-negotiated fetch sends) for the pattern; reuse or extend that file for further
  RDF media types rather than inlining a new one. Specs that assert on the same value (e.g. a
  test checking a request's `Accept` header) should import the same constant too, for the usual
  reason — it's an external, stable protocol value (an IANA media type here), not a business
  rule the test exists to catch a typo in.
- Every environment-specific value (`apiBaseUrl`, Keycloak config, etc.) is read through an
  injectable `ConfigService` (`core/config.service.ts`), never by importing `environment`
  directly from application code. `app.config.ts` is the one other place allowed to import it,
  since it wires providers before the injector exists and so can't use DI at all.
- Injectable services use the `@Service()` decorator (`import { Service } from '@angular/core'`)
  instead of `@Injectable({ providedIn: 'root' })` — added in this workspace's pinned Angular
  22 as the modern equivalent; bare `@Service()` behaves exactly like
  `@Injectable({ providedIn: 'root' })` (tree-shakable, root-provided) unless you pass
  `{ autoProvided: false }` or a `factory`.
- Prefer signals over manually calling `.subscribe()` and writing the result into a
  `signal.set(...)`. For one-shot or route-driven HTTP data specifically, prefer
  `rxResource` (`@angular/core/rxjs-interop`) over `toSignal` — it gives `.value()`,
  `.error()`, and `.isLoading()` signals for free instead of hand-rolled loading/error state,
  and its `params` callback re-runs the loader reactively (e.g. driven by a route-bound
  `input()`, via `provideRouter(routes, withComponentInputBinding())` — see `SchemaDetail` in
  `metadata-point-client` for the pattern of binding a route param straight to a component
  `input()` instead of injecting `ActivatedRoute`). Note `resource.value()` throws if the
  resource is in its error state, so always check `.error()` first in the same `@if`/`@else if`
  chain rather than after it.
- Keep components presentational: they may own inputs, signals for interaction state, event
  handlers, and template-facing resource state, but business logic belongs in an injected
  `@Service()`. Move query construction, response parsing, filtering, validation, and
  multi-source orchestration into that service and unit-test the service directly; components
  should delegate those rules rather than hiding them in private helpers or RxJS pipelines.
- A `linkedSignal` seeded from an object `input()` resets whenever that input changes _identity_,
  not value. A parent that passes `[range]="rangeOf(field)"` builds a fresh, equal object on every
  change detection, so a `linkedSignal` holding an edit in progress (a draft) is wiped after each
  keystroke. Caught in `@health-ri/search-builder-ui`'s `RangeFacet`, where a typed number was gone
  before the input lost focus while a date (committed at once on `change`) seemed fine. Seed it
  from a `computed` with a value `equal` instead (`computed(() => this.range(), { equal: ... })`),
  or have the parent pass a stable object.
- `viewChild<T>('templateRefVar')` with a _string_ locator always resolves to
  `Signal<ElementRef<T> | undefined>`, never `Signal<T | undefined>` — this holds even for a
  template variable on a plain native element (e.g. `<form #resourceForm>`), not just on a
  component/directive instance. Read `.nativeElement` to get the actual DOM element; a type
  parameter of `viewChild<HTMLFormElement>('resourceForm')` type-checks but is a lie about the
  _signal's_ value, not the element you eventually get to by unwrapping it — confirmed by
  `resource-editor.ts`'s `resourceForm` (added for `reportValidity()`, see the next bullet)
  throwing `reportValidity is not a function` until fixed to
  `viewChild<ElementRef<HTMLFormElement>>(...)` + `.nativeElement.reportValidity()`.
- Native HTML constraint validation (`required`, `type="url"`/`"email"`, `pattern`, etc.) only
  ever actually _runs_ via a `<form>` element's `checkValidity()`/`reportValidity()` — setting
  `type="url"` on an `<input>` alone does nothing by itself unless something calls one of those.
  Wrap the relevant fields in a plain `<form #someForm>` (no `FormsModule`/`ngForm` needed for
  this), get it via `viewChild<ElementRef<HTMLFormElement>>('someForm')` (see the bullet above),
  and call `.nativeElement.reportValidity()` before proceeding — it reports and focuses the
  first invalid control itself via the browser's own accessible UI, so there's nothing further
  to build. Since none of this app's buttons are `type="submit"`, add
  `(submit)="$event.preventDefault()"` on the `<form>` too — pressing Enter in a lone text input
  inside a real `<form>` still triggers a native submit event even with no submit button, which
  with no `action` set would otherwise reload the page. `resource-editor.ts`'s "uri" widget
  (`type="url"`, already present since milestone 7) was silently unchecked until this pattern
  was added in milestone 8 — jsdom implements the full constraint-validation API correctly
  (confirmed directly), so this is exercised by Jest specs too, not just real-browser e2e.
- Unlike the constraint-validation API above, jsdom has **no `scrollIntoView` implementation at
  all** (confirmed directly: `element.scrollIntoView` is `undefined`, not a no-op) — a method
  that scrolls an element into view (e.g. `PropertyField.focusAndScrollIntoView`, used to jump
  to a field from `resource-editor`'s error sidebar) must call it as
  `element.scrollIntoView?.(...)`, or every Jest spec that exercises it throws. Don't assume a
  DOM API jsdom is missing for one thing (constraint validation) is also missing for another
  (scrolling) — check each one directly rather than pattern-matching from the last surprise.
- `inject(ElementRef<HTMLElement>)` (a generic type argument on the value passed to `inject`,
  not on the field) type-checks under `ts-jest` but fails the real production build with
  `TS2347: Untyped function calls may not accept type arguments` under the Angular/esbuild
  compiler — `nx test` alone won't catch this. Annotate the field's own type instead and call
  `inject` with no type argument: `private readonly elementRef: ElementRef<HTMLElement> =
inject(ElementRef);`. More generally: always run `nx build`, not just `nx test`, before calling
  an Angular change done — this app's Jest transform is measurably more lenient about some type
  errors than the real AOT/esbuild compiler is.

- A component that edits a value the parent holds emits a **patch** (`Partial<T>`, just what
  changed), never the whole object rebuilt from its own input. The input only updates when the
  parent re-renders, so two edits before that (browser autofill fills several fields in one tick)
  would each be built from the same stale object and the earlier one lost. The parent applies each
  patch to its latest state, a signal that is current the moment it is written. `data-request-client`'s
  step components and `RequestEditor.edit` are the pattern; it was found by an e2e run, not by a
  unit test, which is why `request-editor.spec.ts` now has a spec that edits three fields with no
  change detection in between.

Not lint-enforceable, so watch for it in review: once a UI element (button, checkbox, divider,
etc.) is used in two places, extract it into its own small standalone component rather than
copy-pasting the markup — don't wait for a third occurrence.

## Sharing DTOs with the server (generated types)

The paired Rust server is the single source of truth for every JSON DTO — this client never
hand-writes a TypeScript `interface` mirroring a Rust struct. See the `rust-axum-sqlx-service`
skill's matching section for how the server side (`utoipa`/`utoipa-axum`) produces the
`openapi.json` this all starts from. Both `metadata-point-client` and `federated-catalog-client` already
have this wired; a **new** client copies the same shape:

- **`core/api-types.ts` is generated by `openapi-typescript`**, via each client's own
  `generate-types` Nx target (`nx run <name>-client:generate-types`, `dependsOn:
["<name>-server:generate-openapi"]`) — never hand-edited. It's committed to git (like
  `openapi.json` on the server side), so a DTO change produces one reviewable diff spanning both
  the Rust struct and this generated file, in the same PR.
- **Do NOT mark `generate-types` (or anything depending on another project's generated output)
  `"cache": true`.** Nx hashes a task's declared file inputs _before_ the task graph actually
  runs its dependencies, so a client target that lists the server's `openapi.json` as an input
  can hit a stale cache entry from _before_ the server's `generate-openapi` task regenerated
  that same file earlier in the very same invocation — silently keeping a client on an old
  schema. This was caught directly (a genuine duplicate-`operationId` bug's fix didn't show up in
  the client's generated file until `--skip-nx-cache`). The server-side `generate-openapi`
  target is safe to cache (its inputs are its own ordinary source tree, not another task's
  output); only the _consuming_ side needs to skip caching.
- **Existing per-feature `*.model.ts` files stay, but become thin re-exports**, not hand-written
  `interface`s — this preserves every existing import site with zero call-site changes:
  ```ts
  import type { components } from '../core/api-types';
  export type MetadataSchemaSummary = components['schemas']['MetadataSchemaSummary'];
  ```
  Rename freely on the client side where the generated schema name doesn't fit local convention
  (e.g. `shacl_validation::Violation` → `export type ResourceViolation =
components['schemas']['Violation']`) — the alias is what every other file imports, so nothing
  downstream needs to know the server's own type name.
- **`core/api-types.ts` must be excluded from ESLint**, not fixed — its own codegen shapes
  (index-signature response `headers`, etc.) don't follow this repo's hand-written style rules,
  and it's regenerated on every schema change anyway. Add a global-ignore entry to that app's own
  `eslint.config.mjs`:
  ```js
  { ignores: ['**/src/app/core/api-types.ts'] },
  ```
  Keep the `**/` prefix: flat-config `ignores` globs resolve relative to ESLint's cwd, and
  the app's `lint` target (inferred by `@nx/eslint/plugin`) runs `eslint .` from the app's
  own directory, while running `eslint` from the workspace root (or through an editor) uses a
  different cwd. A path anchored to either one (`src/app/...` or `apps/<name>-client/...`)
  silently stops matching under the other.
- Only endpoints with a genuine, struct-typed JSON contract get a generated type at all — RDF
  content-negotiated bodies and the raw SPARQL-protocol endpoints stay hand-modeled (or
  unmodeled) exactly as before; see the server-side skill's scope note for why.

## Shared styling

`packages/health-ri-theme` (`@health-ri/theme`) is the shared visual theme both client apps use —
CSS custom-property tokens (colors, font, radii) plus a few reusable primitives
(`.btn`/`.btn--primary`/`.btn--outline`, `.banner`/`.banner--danger`/`.banner--success`,
`.badge`, `.field`, and the recurring content blocks `.code-block`/`.meta-list`/`.data-table`/
`.callout`). A page's own `.scss` holds only that page's layout — spacing, grid areas, a column's
width — and reads tokens; it never re-declares a look the theme or `@health-ri/ui` already
provides. In particular, never re-set `padding`/`border`/`border-radius` on a control that has
`uiTextField`/`uiSelect`: a page selector like `.x select` outranks `.field` and silently breaks
it (it once wiped `.field-select`'s `padding-right`, leaving the dropdown chevron under the
text). The second time the same look shows up in two pages, move it into the theme (or a `ui`
component, if it needs its own template) instead of copying it. When two views of the same thing share a
look that's specific to them rather than theme-wide (e.g. `schema-editor` and
`schema-draft-editor`'s identical field layout), put it in one Sass partial next to them
(`schemas/_schema-form.scss`) that both components `@use`; Angular scopes a copy into each. A
component with no styles of its own has no `.scss` and no `styleUrl` at all, rather than an
empty or comment-only file.

Pages and components read only the theme's `var(--…)` tokens — never a hex/`rgb()` color, a
literal `font-size`, or `monospace` by name — and `stylelint.config.mjs` (the `stylelint` Nx
target, on every project with SCSS, run in CI) enforces the color and font-size parts. Set
`font-size` only from the type scale (`--font-size-xs`/`-sm`/`-md`/`-lg`) and always pair it with
the same step's `line-height: var(--line-height-…)`. A translucent tint is mixed at the point of
use from an existing token (`color-mix(in srgb, var(--color-danger-border) 12%, transparent)`)
rather than added as a one-off token. If a design genuinely needs a value the tokens lack, add a
token (named for its role, not its hue) instead of silencing stylelint; the one standing
exemption is `schema-shape-diagram.scss`, whose SVG `<text>` sizes are in viewBox units.

Stylelint also rejects a `var(--name)` whose `--name` nothing defines (the built-in
`no-unknown-custom-properties`): a browser renders an undefined `var()` as the property's initial
value, so a misspelt or never-added token (`var(--color-success)`, which the theme doesn't have)
silently draws a black border. A name counts as defined when the theme's `_tokens.scss`, any
app's `_app-tokens.scss` (`referenceFiles` in `stylelint.config.mjs`) or the file itself declares
it. A component's own custom property that a consumer or a `[style.--x]` binding sets at runtime
(`--drawer-inset`, `--ui-side-nav-width`), or that a mixin from a partial sets
(`--maturity-color`; the rule does not follow `@use`), is read with a fallback,
`var(--drawer-inset, 0rem)`, so the component renders when nothing sets it. Never put a fallback
on a theme token to quiet the rule: any fallback silences it, so it would hide exactly the typo
it exists to catch. If the token doesn't exist, add it to the theme. One gap to know: every app's
tokens count as defined everywhere, so the rule won't stop `packages/ui` reading the portal's
`--layout-gutter`; shared components read only the shared theme's tokens.

Units: never set a root `font-size` (no `html { font-size: 62.5% }`), so `1rem` stays the
browser's 16px or whatever the user chose. Use `rem` for type, spacing, radii and layout widths,
and `px` only for fine details that shouldn't grow with text (borders, shadow offsets). Form
controls don't inherit `font-family`/`font-size` from the page, so a class that styles a native
control must set both: `.field` already does, so a `uiTextField`/`uiSelect` control needs
nothing extra, but a bare `<button>` styled by hand needs `font-family: inherit` (or
`font: inherit`) too. Media queries use the shared breakpoint from the theme's no-output
`_breakpoints.scss` (`@use 'breakpoints';` then `@media (width >= breakpoints.$wide)`), never a
one-off width.

Accessibility (WCAG AA), measured rather than eyeballed — compute the actual token pair's
contrast before adding or changing a color: 4.5:1 for body text, 3:1 for large text and for UI
boundaries. `--color-highlight` (amber) is 1.89:1 on white, so it is never text on a light
surface, only a fill or boundary (it's fine on the navy header). A form control's edge uses
`--color-border-control` (3:1+), never the decorative `--color-border` (1.43:1). Focus comes from
the theme's global `:focus-visible` double ring (`--shadow-focus`); don't remove or restyle it
per component, and when a focusable element is visually hidden, draw the ring on its visible
container instead (see `shacl-document-field.scss`). Every transition gets a
`@media (prefers-reduced-motion: reduce)` opt-out next to it. Every control has a real label; one
the design shows no visible label for gets a `<label class="visually-hidden">` (or an
`aria-label`), never just a placeholder.

Dark mode follows the OS (`prefers-color-scheme: dark`); `data-theme="light"`/`"dark"` on
`<html>` forces either one. It is entirely a token override (`_tokens.scss`'s `dark-palette`
mixin), so a component never needs its own dark-mode rules: read the right semantic token and it
follows automatically. Use `--color-heading`/`--color-link-hover` for text, never
`--color-primary` (that's the header's navy background in both palettes), and give a new color
token a measured dark value in the mixin in the same change. Never pin `color-scheme` on an
individual control; it's set once on `:root`. To check a change, render it with
`colorScheme: 'dark'` in Playwright (or `document.documentElement.dataset.theme = 'dark'`) as well
as light.

A value only one app needs — a larger type scale, a brand blue — goes in that app's own
`src/_app-tokens.scss` (declared on `:root`, `@use`d from its `styles.scss`), not in the shared theme.
Stylelint allows literals in any `apps/*/src/_app-tokens.scss`, and `font-size` must still be a
`--font-size-[a-z]+` token (letters only, so `--font-size-title`, not `--font-size-card-title`).
Size an icon with a custom property (`--pt-icon-size`) rather than a `font-size` the lint rule
would reject. An app that doesn't want the theme's OS-driven dark mode (`portal-client`) pins
`data-theme="light"` on `<html>` instead of shipping unmeasured dark values.

A new `@health-ri/ui` primitive or variant ships with a Storybook story in the same change,
including an all-states story; see `packages/ui/README.md`'s Storybook section. Delete any stub
stories `nx g` generates rather than committing them.

A template that uses a `@health-ri/ui` primitive (`uiButton`, `uiTextField`, `<ui-dropdown>`, ...)
must list it in its component's `imports`. Angular won't catch a missing one: an unknown
attribute on a native element compiles fine and just renders unstyled. Each client app's
`ui-imports` target (`scripts/check-ui-imports.mjs`, which reads the primitives straight from
`@health-ri/ui`'s exports) checks this, and that app's `lint` depends on it.

Unlike `@health-ri/shacl-form` (a TS library resolved via a `tsconfig.base.json` path alias), this
package ships pure Sass with no runtime logic, so a new consumer wires it up
differently: add `"stylePreprocessorOptions": { "includePaths": ["packages/health-ri-theme/src"] }`
to the app's `project.json` `build.options`, add `"health-ri-theme"` to its
`implicitDependencies` (Nx can't see a Sass include path, so without it a theme change neither
invalidates the app's cached build nor counts as affecting it, and its container image would be
reused stale), then `@use 'health-ri-theme';` in that app's own
`styles.scss` (see that package's README for the two ways a different party can reskin this —
overriding the CSS custom properties, or forking the package outright).

A running `nx serve` dev server does **not** pick up a change to `stylePreprocessorOptions` (or
to `styles.scss` gaining a brand-new top-level `@use`) via its own file-watcher/HMR — confirmed
directly: the page kept rendering with zero theme styles applied until the dev server process was
killed and restarted. Component-scoped `.scss` edits and template/TS changes hot-reload fine as
usual; it's specifically a workspace/build-config-level style change that needs a fresh `nx serve`
to actually take effect. If a style change isn't showing up live and it isn't a browser cache
issue, restart the dev server before assuming the CSS itself is wrong.

## Staying current

Angular, keycloak-angular, and keycloak-js should track their latest major (CLAUDE.md's
Engineering philosophy explains why). Run `pnpm outdated` and check the `Latest` column, not
just whether a package is listed — e.g. `keycloak-angular` intentionally follows Angular's own
major version number (see its README's version table), so bumping Angular to a new major means
bumping `keycloak-angular` to match, not independently. The one thing in this workspace that is
_not_ current on its latest major is TypeScript (pinned to 6.0.x, not 7.x) — that's a deliberate
exception forced by `@angular/compiler-cli`'s own peer dependency, not something to fix here.

## Content-driven apps and URLs from content

`portal-client` has no route per page: one `**` route renders whatever the server has at the
current path (see `docs/apps/portal.md`). Two gotchas from building it:

- **Never give `routerLink` a URL string that has a query or fragment.** A string is one path
  segment, so `/services?f[0]=x` navigates to `/services%3Ff…`. Split it (`splitInternalUrl` in
  `core/link-target.ts`) and bind `[routerLink]`, `[queryParams]` and `[fragment]`. Links inside
  injected rich-text HTML bypass Angular, so `RichText` intercepts their clicks and calls
  `router.navigateByUrl`.
- **Query-string keys are user input.** A filter keyed by `f[0]=<facet>:<value>` must not index a
  plain object with the facet: `?f[0]=__proto__:x` would reach `Object.prototype`. Read only own
  properties (`Object.hasOwn`) and build objects with `Object.fromEntries`; see
  `ServiceFilterService` and its spec.
- **Angular's sanitizer drops `id`, `style` and `data-*`** from injected HTML. An `id` that an
  in-page link targets (`href="#chapter_2"`) has to travel as something that survives: the crawl
  writes it as an `anchor-<id>` class and `RichText` turns it back into an id. A bare `#x` link would
  also resolve against `<base href="/">` and leave the page, so `RichText` turns it into a fragment
  navigation, and the router needs `withInMemoryScrolling({ anchorScrolling: 'enabled' })` or a
  fragment changes the URL without scrolling.
- **Two standalone components that render each other** (`Block` ⇄ `TwoColumnsBlock`) are a module
  import cycle, and one decorator runs before the other class exists: `NG0919` at runtime, only on a
  page that actually uses the inner block. Break it with `imports: [forwardRef(() => Block)]`.
- **Dutch compounds outgrow a phone**: a 32 px "Gezondheidsdatacatalogus" is wider than 390 px, so
  headings carry `overflow-wrap: break-word; hyphens: auto`, rich-text tables scroll inside their own
  box, and a CSS grid child that must shrink needs `min-width: 0` (or `minmax(0, 1fr)`).
- An `<iframe src>` needs `bypassSecurityTrustResourceUrl`; only do that for a URL a service built
  from a validated host and id (`VideoEmbedService`), never for a URL taken from content as is.

## Page structure in `metadata-point-client`

Every page is built from the same few shared pieces, so a new one should reuse them instead of
adding another way to do the same thing:

- `shared/breadcrumbs` (`mdp-breadcrumbs`) says where the page sits; the last item is the page
  itself and is not a link. Build the items from the route (and, when reached through a schema,
  that schema), not from browser history.
- `shared/tabs` (`mdp-tabs`) owns only choosing a tab (ARIA tab pattern, arrow keys); the page
  shows the matching `role="tabpanel"` and loads a tab's data lazily (an `rxResource` whose
  `params` is `null` until its tab is open).
- `resources/resource-display.service.ts` is the one place that decides how a resource is named
  (`title`, never the id), typed, owned (`You`) and highlighted for a search term. Highlight with
  `mdp-highlighted-text` (text segments, never bound HTML).
- The catalogue (`/resources`) is the single place resources are browsed and searched. Its filters
  all live in the URL and are read by `SearchBuilderService`; `/search` redirects to it and a
  schema's resources are `/resources?schema=<id>`. Free-form SPARQL is `/resources/sparql`.
- Reading a resource's RDF as labelled rows and splitting a form's fields into required and
  optional are `@health-ri/shacl-form` functions (`buildResourceView`, `groupShapes`), not
  component code. A class's own node is found root-first (`rdf-document.ts`), because a document
  that merely mentions a licence node must not be mistaken for a licence.
- A page that cannot be shown uses `shared/error-state` (`mdp-error-state`): a heading, one
  sentence, an optional "Try again" and a way out. Tell a missing thing from a failed load with
  `isNotFoundError` (`core/http-error.ts`); never leave a bare "Unable to load" with nowhere to go.
  An address that matches no route lands on `shared/not-found`.
- A 401 from our own API marks the session ended (`core/session-expired.interceptor.ts`) and
  `mdp-session-notice` offers "Sign in again"; do not handle 401 per page.
- Say a save happened with `FlashMessageService` + `<mdp-flash-message />` (shown once to the next
  page), not a query parameter. Every editor has a Cancel link.
- SHACL violations reach a person as sentences from `ViolationTextService`, never the validator's
  own wording; add a pattern there (with a spec) when the validator gains a new message form.
  Form controls carry `aria-required`, `aria-invalid` and `aria-describedby`.
- Below `breakpoints.$narrow` a label sits above its value, and a wide table goes inside
  `.table-scroll`; an e2e spec at 360px (`phone-layout.spec.ts`) guards against sideways scroll.
- A list that can grow is paged by the server (see `AGENTS.md`), never sliced in the browser:
  `ResourceService.list` takes the page, page size and order and returns `{ items, total, page,
page_size }`; `SearchBuilderService` keeps them in the URL and holds only that one page; the page
  renders `@health-ri/ui`'s `Pagination` + `PageSize` from `total`. Narrowing or reordering returns
  to page 1. The catalogue's field filters are not computed in the browser either: they travel as
  `facet_value`/`facet_range` parameters and the server applies them in the same SQL query that
  pages (`resource_facets.rs`, over the `resource_field_values` table), and a facet's values come
  from `/api/resources/facets/*`.
- The same holds for every other list. `core/list-paging.ts` has what they share (the `page` /
  `per_page` URL parameters and their validation, the page sizes, `fetchPageOrLast`, which shows the
  last page for one past the end) and `core/router-query.ts` the URL's query as a signal. The schema
  list is `SchemaListService` (text, order and page in the URL; the server narrows and pages), a
  schema's versions page through `SchemaService.listVersions`, and a choice among schemas is the
  searchable `mdp-schema-picker` (`SchemaService.list({ text })` for matches, `find(ids)` to name
  the chosen) rather than a `<select>` of all of them. Schema drafts are paged the same way
  (`SchemaService.listDrafts`, curators only, at `/schemas/drafts`): a schema never released is in
  no public list, so that page and `SchemaDetail`'s "not released" state are the way back to it,
  and releasing happens on the draft page (`mdp-schema-release`, with a confirmation step), not on
  the versions page. In an e2e spec choose a schema with
  `chooseSchema` (`e2e/support/schema-picker.ts`) and reach one in the list with `/schemas?q=<label>`.
- Reading needs no sign-in: the front page, the catalogue, records, schemas and their versions and
  the SPARQL page have no `authGuard`, matching the server's open routes. Only pages that change
  something (create, edit, draft) carry it. The front page (`''`, `home/`) reads the public
  `GET /api/about` (the Metadata Point's own description, deployment config) and `GET /api/summary` (the
  commonest resource types with counts, and the schema count) and shows two doors, one to find data
  (a search into the catalogue, a link per type) and one to maintain it (log in; once signed in,
  New record, Your records, Schemas). `HomeService` builds every address and the developer `curl`
  example; `Home` only lays them out. `MeService` is the one place that tells a visitor from a
  signed-in person: `signedIn`, and `get()` answers `null` without asking `/api/me` when no one is
  signed in (an anonymous call is a 401, and a 401 reads as "session ended"). A control that needs
  an account (New resource, the catalogue's Record keeping) is shown only when `signedIn`; one that
  needs a role or ownership already follows from `get()`. A component spec that uses `MeService`
  provides `{ provide: Keycloak, useValue: { authenticated: true } }`. Its e2e spec
  (`home.spec.ts`) reads the server's own `/api/about` rather than spelling out a title, because
  `reuseExistingServer` may be a server with its own config; `public-access.spec.ts` walks the app
  as a visitor (`test.use({ storageState: { cookies: [], origins: [] } })`), and `auth.setup.ts`
  logs in through a guarded page (`/resources/create`).
- Wayfinding: every route has a
  `title` and `PageTitleStrategy` turns it into `<page> · Metadata Point` for the tab, while a page
  about one thing (a record, a schema) names itself with `PageTitleService.set` once it has
  loaded. `app.html` starts with a skip link that moves focus to `main#main`. A record opens with
  `mdp-key-facts` (`KeyFactsService`: licence, access, how to get it, publisher, contact, dates,
  read from the record's labelled view, "Not stated" for licence and access when missing), so a
  reader sees the answers before the full property list.
- Targets and names: a control a finger must hit is at least 24px (`.field-checkbox`,
  `.field-radio`, breadcrumb links); table headers are `<th scope="col">`; a button or link that
  repeats in every row carries an `aria-label` that names its row ("Fields of Dataset").
- Never show an IRI as a value or a label: types and linked terms go through `readableName`
  (`@health-ri/shacl-form`; `ResourceDisplayService.typeLabel`), with the full address as the
  link's `title`. A property whose own name means little is said plainly in `resource-view.ts`'s
  `PLAIN_LABELS`.

## Auth model

- `keycloak-angular`'s functional API is used throughout (`provideKeycloak`,
  `includeBearerTokenInterceptor`, `createInterceptorCondition`) — not the legacy
  `KeycloakAngularModule`/`KeycloakService` class API.
- The Bearer-token interceptor only attaches tokens to requests matching the
  `INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG` `urlPattern` (scoped to `environment.apiBaseUrl`).
  Never widen this to match all outgoing requests — it would leak the access token to any
  third-party API a component calls.
- Components read auth state by injecting the `Keycloak` class from `keycloak-js` directly
  (`inject(Keycloak)`), not through a wrapper service — `keycloak-angular` registers the
  live instance as `Keycloak` in Angular's DI.
- To protect a route, use `createAuthGuard` from `keycloak-angular` rather than a hand-rolled
  `CanActivate`.

## Testing gotcha

`keycloak-js` ships ESM-only (`"type": "module"`, no CJS build). Jest's default
`transformIgnorePatterns` skips `node_modules`, which breaks on its `export default class`.
Every client app's `jest.config.cts` carries:

```
transformIgnorePatterns: ['node_modules/(?!.*\\.mjs$|.*keycloak-js)'],
```

Keep this when regenerating or hand-editing a client app's Jest config. Specs that render
`App` (or anything injecting `Keycloak`) must also provide a `Keycloak` value in the testing
module, e.g. `{ provide: Keycloak, useValue: { authenticated: false } }` — the real class has
a constructor that talks to the network.

Testing a component that uses `rxResource`/`HttpClientTesting` together: call
`fixture.detectChanges()` then immediately call `httpMock.expectOne(...)` — do **not**
`await fixture.whenStable()` first. `whenStable()` waits for the HTTP request's pending task to
resolve, which only happens once you flush it via the `TestRequest` from `expectOne`; awaiting
stability first deadlocks the test until Jest's timeout. `await fixture.whenStable()` (or
another `detectChanges()`) belongs _after_ the `.flush(...)` call, to let the resource settle
before asserting on the rendered DOM.

**Any `rxResource` re-triggered by a signal write, not just a read of another resource's
`.value()`**, needs one extra step beyond the rule above. This covers three shapes, all the same
underlying cause: **one `rxResource` whose `params` reads another `rxResource`'s `.value()`**
(e.g. `schema-versions.ts`'s `compatibility` resource, fetched only once `existingDraft` has
resolved); **a resource re-triggered via `.reload()`** from inside another request's success
callback (e.g. `schema-draft-editor.ts` reloading `existingDraft` after a save); and **a resource
whose own `params` reads a plain signal a click handler writes to** (e.g. `resource-list.ts`'s
`resources` resource re-fetching when its `submittedSearch` signal changes on a "Search" button
click — no second resource involved at all, just the same resource's own params signal). In every
case, a bare `fixture.detectChanges()` right after the triggering action (the flush, the
`.reload()` call, or the click) is not enough to make the resource actually dispatch its new HTTP
request — that re-evaluation runs through a real microtask-scheduled effect queue, not
synchronously within whatever callback changed the signal. The fix is one real microtask turn:
`await Promise.resolve();` _then_ `fixture.detectChanges();`, _not_ `await fixture.whenStable()`
(it would deadlock exactly as in the rule above — the new request registers as a pending task
_during_ the wait, which can only be flushed _after_ the `await` returns).

This app has **no zone.js at all** (no dependency, no polyfill file, and `provideRouter`/
`app.config.ts` never opts into it either) and this is not incidental — confirmed by
`fakeAsync`/`tick()` (from `@angular/core/testing`) failing outright with "zone-testing.js...
could not be found" when tried here, so they are not an option for this or any other spec in
this workspace. `TestBed.tick()` (the public replacement for the deprecated `flushEffects()`)
was also tried first and does **not** help with this specific case — it flushes template/view
effects, not whatever internal scheduling `rxResource` uses to react to a dependency change or a
`.reload()` call, so the request still doesn't appear even after calling it. A bare
`await Promise.resolve()` is the correct, minimal, zoneless-compatible primitive for this — not
a workaround to be replaced with something more "proper" if you hit this again.

Testing a **service** that uses `rxResource` internally (state-holding services like
`search-builder.service.ts`, not the stateless HTTP-wrapper services like `resource.service.ts`)
needs a real component fixture, not a bare `TestBed.inject(SomeService)` — confirmed directly by
tracing a resource's `.value()`/`.status()`: with no fixture ever created, its `rxResource`s never
run at all (no HTTP request ever dispatched), regardless of how many `TestBed.tick()` calls follow.
Declare a trivial `@Component({ template: '' })` test host that injects the service
(`readonly service = inject(SomeService);`), `TestBed.createComponent(TestHost)` it, and drive
`fixture.detectChanges()` (plus the `await Promise.resolve()` rule above for every subsequent
signal-triggered re-fetch) exactly as you would for a component spec.

## Local Keycloak, for testing without a browser

```
curl -X POST http://localhost:8080/realms/healthri/protocol/openid-connect/token \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=password&client_id=<client-id>&username=testuser&password=testuser"
```

`testuser`/`testuser` is seeded by `tools/docker/keycloak/healthri-realm.json` on
`docker compose up`. Use the returned `access_token` as a Bearer token against the paired
Rust server to test the full auth flow end-to-end.
