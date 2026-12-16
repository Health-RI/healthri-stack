# @health-ri/ui

Shared Angular UI primitives for this workspace's `apps/*-client` apps — the first real Angular
component library in this repo (`@health-ri/shacl-form`, `@health-ri/search-builder`, and
`@health-ri/health-ri-theme` are all framework-agnostic TS/Sass, on purpose; see each app's own
`eslint.config.mjs` for the `angularConfig({ prefix: 'ui' })` selector-prefix convention this
package itself follows).

Two kinds of exports, matching two different needs:

- **Marker directives** (`Button`, `TextField`, `Select`, `Checkbox`) apply this workspace's
  shared styling (`@health-ri/theme`'s `.btn`/`.field`/`.field-checkbox` classes) to a native
  `<button>`/`<a>`/`<input>`/`<textarea>`/`<select>` via an attribute selector, without wrapping
  it in an extra element — the element keeps its own native semantics (form submission,
  `routerLink` navigation, constraint validation) exactly as before, just styled consistently.
  Existing `[value]`/`(input)`/`(change)` bindings don't change at all; just add the attribute
  (`uiButton`, `uiTextField`, `uiSelect`, `uiCheckbox`).
- **`Dropdown`** is a real component: a text/url input with an explicitly-styled suggestion
  popup — the reusable version of the value-suggestion autocomplete `metadata-point-client`'s
  `search-builder`/`filter-row` first built. Deliberately not a native `<datalist>`: no browser
  lets page CSS control a datalist popup's own colors, which is what originally produced
  white-on-white suggestion text once the OS preferred dark mode, back when this theme had no dark
  palette. The popup is styled from the theme's tokens, so it follows the dark palette too.
  `Dropdown` is presentation-only — it
  renders whatever `suggestions` it's given and emits `valueChange`; fetching suggestions
  (debouncing, deciding _when_ to ask) stays the consumer's job.

- **Components with their own template**, all presentational (they render what they're given and
  emit events; deciding what is valid, complete or allowed stays the consumer's job):
  - `Banner` (`<ui-banner variant="danger|success">`): an inline message with the right ARIA
    live role; takes projected content, so it can hold a list. Use it for a failed request instead
    of any native dialog.
  - `FormField` + `FormFieldControl`: a label, hint and error around one control, wired together
    (`for`/`id`, `aria-describedby`, `aria-invalid`, `aria-required`). Put `uiFormFieldControl` on
    the control, next to `uiTextField` or `uiSelect`.
  - `RadioGroup`: a `<fieldset>` of native radios for a question with a few answers.
  - `Stepper`: the progress indicator of a multi-step form; its words (`stateLabels`) are an
    input.
  - `Pagination` + `PageSize`: the buttons that move between the pages of a long list, and the
    choice of how many items a page holds. Both are presentational (they emit `pageChange` and
    `sizeChange`; the consumer keeps the position, usually in the URL), and their words are
    inputs. The arithmetic (`pageSlice`, `pageRange`, `clampPage`, `visiblePages`) is exported
    too, so a list and its buttons follow the same rules.
  - `FileUpload`: choose or drop one file, show the attached one with a progress bar. It never
    reads or checks the file: limits and the upload belong to the consumer.
  - `SaveStatus` + `FieldSaveStatus`: the "Saving… / Saved / Not saved" line of a form that saves
    as you type, and the same as a badge next to one field. The consumer's autosave code decides
    what is true; these decide how and when to show it.

- **Form components ported from fairdata-form** (Django, Bootstrap and htmx), equally
  presentational: their words are a `labels` input, and saving, fetching and validating stay with
  the consumer.
  - Workspace shell: `SideNav` (+ `SideNavGroup`, `SideNavItem`, `SideNavLabel`, `SideNavBrand`,
    `SideNavToggle` on the app's own links), `DetailPanel`, `Toast`.
  - A long form and its related records: `SectionIndex`, `MaturityMeter`, `Drawer` (native
    `<dialog>`, stackable), `ReferenceField` (choose or create a linked record), `InlineSubform`
    (a small value object such as a period of time, inline).
  - Repeatable values: `TagInput`, `TextBlockList`, `UrlList` (with a language per value and a cap
    per language), `RemoveInvalid`, `DefaultProposal`, `InlineEdit`.
  - A controlled vocabulary: `OptionPicker` in four modes (`list`, `dropdown`, `search`,
    `browse`), with `OptionChip`, `OptionTree` and the `presentationMode` rule that picks the mode
    from a vocabulary's size and shape.
  - Single values and the field around them: `FieldShell` (a `FormField` with the recommended
    marker, help text and a slot for `FieldSaveStatus`), `RequirementBadge`, `ControlState` (the
    valid, invalid and saving look inside a control), `DurationInput` and `DateTimeInput` (with
    their ISO 8601 helpers), `CatalogDatasets`.

## Using it in an app

Both apps already load `@health-ri/theme` globally (see that package's own README) — `Button`/
`TextField`/`Select`/`Checkbox` rely on that for their actual CSS; `Dropdown` ships its own
component-scoped styles and needs nothing extra.

```ts
import { Button, TextField } from '@health-ri/ui';

@Component({
  imports: [Button, TextField],
  // ...
})
```

```html
<button uiButton type="button" (click)="submit()">Save</button>
<a uiButton variant="outline" routerLink="/cancel">Cancel</a>
<input uiTextField type="text" [value]="label()" (input)="onLabelInput($event)" />
```

## Storybook

Every primitive has a story next to it (`*.stories.ts`), loading `@health-ri/theme` exactly as
the apps do (`.storybook/preview.scss`, plus the Lato font in `.storybook/preview-head.html`).
The toolbar's **Theme** switch previews the OS default, or forces light or dark by setting
`data-theme` on `<html>`, the same override the theme supports.

```
pnpm nx storybook ui          # workbench on http://localhost:4400
pnpm nx build-storybook ui    # static build into dist/storybook/ui
```

A new primitive or variant gets a story in the same change, including an "all states" story
showing every variant and state (disabled, empty, multiple) together; that's how a missing state
gets noticed (it's how `.field` turned out to have no disabled style). `build-storybook`
compiling every story is the check that none is broken; Storybook's portable-stories API
(`composeStories`) doesn't cover Angular, so there's no per-story unit test.

Storybook's Angular framework still builds with webpack, so `@angular-devkit/build-angular` is a
dev dependency alongside the apps' esbuild `@angular/build`. Keep both on the same Angular
version.

### Storybook as a container image

The static build is also an image (nginx, unprivileged, port 8080), so the workbench can be hosted
for people who do not run the repository. It holds no configuration and calls no API. It is its
own Nx project, `healthri-storybook` (`apps/healthri-storybook`), which depends on this package.

```
pnpm nx docker-build healthri-storybook      # builds the image `healthri-storybook`
docker run --rm -p 8080:8080 healthri-storybook   # http://localhost:8080
```

The Images workflow publishes it as `ghcr.io/health-ri/healthri-storybook:<commit sha>` like the
other images, whenever this package or the theme changes (`docs/deployment/test-environment.md` has the rest).

## Running unit tests

Run `nx test ui` to execute the unit tests.
