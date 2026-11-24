# UI components

The shared building blocks for the screens of every Health-RI app: buttons, form fields, messages,
page navigation and save indicators. Because every app uses the same pieces, the apps look and
behave alike, work in light and dark mode, and can be used with a keyboard and a screen reader.

The package is called `@health-ri/ui`.

## What's in it

### Actions

| Component  | What it is                                                                                                                                | In code    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| **Button** | A button for an action: filled for the main action on a page, outlined for the rest. Also works on a link that should look like a button. | `uiButton` |

### Forms

| Component       | What it is                                                                                                | In code                                  |
| --------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **Text field**  | A box to type text into, on one line or several.                                                          | `uiTextField`                            |
| **Select**      | A list to pick one option from.                                                                           | `uiSelect`                               |
| **Checkbox**    | A box to tick on or off.                                                                                  | `uiCheckbox`                             |
| **Radio group** | A question with a few answers, of which you pick one.                                                     | `<ui-radio-group>`                       |
| **Dropdown**    | A text or web-address field that suggests values while you type.                                          | `<ui-dropdown>`                          |
| **Form field**  | The label, hint and error message around one field, linked so a screen reader reads them together.        | `<ui-form-field>` + `uiFormFieldControl` |
| **File upload** | Choose or drop one file. Shows the attached file with a progress bar and a button to remove it.           | `<ui-file-upload>`                       |
| **Stepper**     | The steps of a form spread over several pages: where you are, what is done, and where there is a problem. | `<ui-stepper>`                           |

### Messages

| Component  | What it is                                                                                                | In code       |
| ---------- | --------------------------------------------------------------------------------------------------------- | ------------- |
| **Banner** | A message on the page: red when something went wrong, green when it worked. A screen reader announces it. | `<ui-banner>` |

### Saving as you type

| Component             | What it is                                                                                                                       | In code                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| **Save status**       | The "Saving… / Saved / Not saved" line of a form that saves while you type.                                                      | `<ui-save-status>`       |
| **Field save status** | A small badge next to one field's label: saved, or not saved with a Retry button, or typed but not yet saved with a Save button. | `<ui-field-save-status>` |

### Long lists

| Component      | What it is                                           | In code           |
| -------------- | ---------------------------------------------------- | ----------------- |
| **Pagination** | The buttons under a long list to go to another page. | `<ui-pagination>` |
| **Page size**  | The choice of how many items a page shows.           | `<ui-page-size>`  |

## What they don't do

These components only show things and pass on what the user does. Everything else stays in the app
that uses them: checking whether an answer is valid, fetching suggestions, saving, uploading, and
remembering which page of a list you are on. All their words come from the app as well, so they
work in Dutch, English or any other language.

Use a Banner for an error, never a browser pop-up (`alert`, `confirm`).

- **Form components ported from fairdata-form** (Django, Bootstrap and htmx), equally
  presentational; their words are a `labels` input, and saving, fetching and validating stay with
  the consumer (see the FAIR Data Point's "Forms and autosave" and "Form workspace and layout"
  docs pages):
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

There are two kinds of component:

- **A look for an ordinary element.** Button, Text field, Select and Checkbox add no element of
  their own. You put an attribute on a normal `<button>`, `<a>`, `<input>`, `<textarea>` or
  `<select>`, and it gets the shared look. The element keeps working exactly as before: a button
  still submits its form, a link still navigates, and your existing bindings stay as they are.
- **A component of its own.** All the others are their own element, such as `<ui-banner>`.

Import what you use and add it to the component's `imports`:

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

Every app already loads the shared theme (`@health-ri/theme`, see that package's README), which
gives Button, Text field, Select and Checkbox their look. The other components bring their own
styles and need nothing extra.

To show a label, hint and error with a field, wrap it in `<ui-form-field>` and put
`uiFormFieldControl` on the field itself, next to `uiTextField` or `uiSelect`.

## Seeing every component

Every component has a Storybook page that shows all its states side by side: enabled, disabled,
empty, with an error. The **Theme** switch in the toolbar shows it in light or dark mode.

```
pnpm nx storybook ui          # http://localhost:4400
pnpm nx build-storybook ui    # static build into dist/storybook/ui
```

A new component, or a new variant of one, gets its Storybook page in the same change, including
one story that shows every state together. That is how a missing state gets noticed: it is how we
found that text fields and selects had no disabled style.

## Tests

```
pnpm nx test ui
```

Building Storybook (`build-storybook`) is also a check: it fails when a story no longer compiles.
There are no unit tests per story, because Storybook's API for that (`composeStories`) does not
support Angular.

## Details for maintainers

- **Why the Dropdown is not a native suggestion list.** Browsers don't let a page style the popup
  of a native `<datalist>`. In dark mode that gave white text on a white popup. The Dropdown draws
  its own popup from the theme's colours, so it follows dark mode too. It first appeared as the
  value suggestions in the FAIR Data Point's search filters.
- **Saving as you type.** The app's autosave code decides what is true (saving, saved, failed);
  Save status and Field save status only decide how and when to show it: "Saving…" waits a moment
  before it appears, "Saved" fades after a few seconds, and "Not saved" stays. The FAIR Data
  Point's "Forms and autosave" page describes the whole design.
- **Pagination arithmetic is exported** (`pageSlice`, `pageRange`, `clampPage`, `visiblePages`),
  so a list and its page buttons follow the same rules.
- **Selector prefix.** Every selector in this package starts with `ui`, set through
  `angularConfig({ prefix: 'ui' })` in its `eslint.config.mjs`, like each app's own prefix.
- **Two Angular build systems.** Storybook's Angular support still builds with webpack, so
  `@angular-devkit/build-angular` is a dev dependency next to the apps' esbuild `@angular/build`.
  Keep both on the same Angular version.
- **Storybook loads the theme the way the apps do**: `.storybook/preview.scss` for the styles and
  `.storybook/preview-head.html` for the Lato font. The Theme switch sets `data-theme` on `<html>`,
  the same override the theme supports.
