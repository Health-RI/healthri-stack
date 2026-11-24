# Forms and autosave

How the record form saves a draft while the user types, and how it keeps three concerns apart:
what a control looks like, what is stored, and what the server says about it. It is also the plan
for porting the form components of [fairdata-form](https://github.com/Health-RI/fairdata-form) (the Django, Bootstrap and
htmx form builder) to Angular.

!!! info "Status"
    Design agreed, first components ported (`SaveStatus`, `FieldSaveStatus` in `@health-ri/ui`).
    The autosave service and the server changes it needs are still to do; see the plan at the end.
    The layout around the form (type menu, sections, drawers) is in
    [Form workspace and layout](form-workspace.md).

## Why the split matters

In fairdata-form the server renders each control, and htmx swaps it after every save. So a save
response can arrive after the user has typed more, and replace the control with an older value.
About 400 lines of its JavaScript (`autosave-order.js`, `save-status.js`, `field-validation.js`)
exist only to stop that: they count triggers per control, drop "superseded" responses, and set
Bootstrap classes on the live nodes by hand so the caret survives.

In Angular the browser keeps what the user typed. The server never sends a control back, only a
verdict about one version of the draft. Most of that code disappears once that is the rule, and
what remains falls into three places.

## Three layers

```mermaid
flowchart LR
  subgraph ui ["@health-ri/ui: how it looks"]
    C[TagInput, OptionPicker, DurationInput, ...]
    S[SaveStatus, FieldSaveStatus]
  end
  subgraph app ["fair-data-point-client: what is true"]
    E[ResourceEditor component]
    A[DraftAutosaveService]
  end
  subgraph lib ["@health-ri/shacl-form: what it means"]
    W[widgets, canonical values, violation to field]
  end
  E -- "value, error, saveState" --> C
  C -- "valueChange, committed, retry" --> E
  E --> A
  A --> W
  A -- "PUT draft, If-Match" --> SRV[(fair-data-point-server)]
  SRV -- "revision + SHACL report" --> A
```

**`@health-ri/ui`: presentation only.** Every ported control takes its value (`model()`), the error
to show, whether it is required, and its save state, and emits `valueChange`, `committed` (blur or
Enter) and `retry`. It knows nothing of HTTP, SHACL or when to save. Its words are inputs, as with
`Stepper` and `Pagination`.

**`@health-ri/shacl-form`: domain rules, no framework.** Which widget a property shape gets (already
there), the canonical form of a value (a date as ISO 8601, a number as a JSON number), and which
field a SHACL violation belongs to: its focus node and `sh:resultPath` identify one field, the same
idea as fairdata-form's `(node_class, path)`. The browser repeats no validation rule of the
server's. As in fairdata-form, it only sets native input types (`url`, `email`, `date`); the server
decides.

**`DraftAutosaveService` (an app `@Service()`): orchestration.** It turns edits into saves and the
server's answers into state, exposed as signals: `fieldState(key)`, `overallState()`,
`violations(key)`, and `retry(key)`. The editor component only binds those to the controls.

### What is true versus how it is shown

The line between the service and a component is this: the service says what is true, the
component decides how to show it.

| Rule | Where | Why |
|---|---|---|
| One save in flight, the latest edit queued behind it | service | decides what reaches the server |
| A save equal to the last stored draft is not sent | service | same |
| An answer for an older revision does not count as "Saved" | service | it is not true for what is on screen |
| A rule over two fields (start date not after end date) flags both | service, from the report | the server checks it, the report names both paths |
| "Saving…" shows only after 400 ms | `SaveStatus` | a fast save would flash; it is a display rule |
| "Saved" fades out after a few seconds | `SaveStatus`, `FieldSaveStatus` | the draft stays saved; only the badge goes |
| A second save while "Saved" still shows bounces the badge | `FieldSaveStatus` | so the second save is seen |
| No motion under `prefers-reduced-motion` | component SCSS | presentation |

So `FieldSaveStatus` takes `state` (`idle`, `saved`, `error`, `unsaved`) and a `settledCount`
that grows with every finished save attempt; it runs its own fade and bounce off those. The service
never sets a timer for the screen.

## Saving the whole draft

A record is one RDF document on the server, validated by SHACL as a whole. The form therefore
saves the whole draft, not a field at a time (fairdata-form's `FieldAnswer` per field would put a
second store next to the document).

1. Each control's change updates the form's values (`PropertyValues`, `NestedValues`).
2. The service waits for a pause in typing, serialises the values with `valuesToRdf`, and compares
   the result with the last draft the server accepted. Equal means nothing is sent.
3. It sends `PUT /resources/{id}` with the draft and `If-Match: <revision>`. Only one is in flight;
   edits made meanwhile wait and go as one save after it.
4. The server stores the draft, valid or not, and answers with the new revision and the SHACL
   report. Store, then flag: a draft may be incomplete, and the user never loses work to a
   validation error.
5. The service maps each violation to a field (`violations(key)`) and marks the revision as saved.

A field's own save state is derived, not tracked per request: a field is "saving" while its local
value differs from the one in the last accepted revision and a save is under way, "saved" once a
revision with its value is accepted, and "error" when the save carrying it failed. The header's
`overallState()` is the same over all fields.

A `412 Precondition Failed` means the draft changed elsewhere (another tab, another editor). The
service stops saving and the form says so; it never overwrites the other change silently.

Publishing is a separate, explicit step (`POST /resources/{id}/publish`), and is where a
non-conforming draft is refused. That is the existing check; autosave does not change it.

## Server changes this needs

Today's `PUT /resources/{id}` does not fit autosave yet:

- It refuses a non-conforming document with `422` unless `force` is set, and with `force` it drops
  the schema link. A draft save must store the document, keep its links, and return the report in
  a `200`.
- It takes no `If-Match`. `GET /resources/{id}` already sends an `ETag`; the `PUT` should check it
  and answer `412` when it no longer matches, and return the new one.
- Editing a published record must not publish each keystroke. Open question: an edit of a
  published record works on a draft copy that replaces the published one when it is published, or
  autosave only applies to drafts and a published record keeps today's explicit Save.

## From fairdata-form to here

| fairdata-form | Goes to |
|---|---|
| `utils/autosave-order.js` | `DraftAutosaveService` (queue, skip-unchanged, stale answers) |
| `components/save-status.js`, `_save-status.scss` | `@health-ri/ui` `SaveStatus` (done) |
| `components/field-validation.js` | split: the verdict into the service, the badge into `FieldSaveStatus` (done) |
| `components/tag-input.js`, `option-picker.js`, `option-browse.js`, `duration-input.js`, `datetime-local.js`, `data-grid.js`, `inline-edit.js`, `intro-popover.js` | `@health-ri/ui`, one component each; option lists come in as inputs, fetching them is the app's |
| `components/form-index.js`, `form-index-chips.js` | `@health-ri/ui` section index; which sections have errors comes from the service |
| `utils/subform-drawer.js`, `components/inline-subform.js`, `detail-panel.js` | `@health-ri/ui` drawer; what opens in it is the editor's |
| `components/maturity-toggles.js` | app, fed by the same report (`countMissingRequired` today) |
| `utils/reference-draft-abandon.js` | service: discard an empty draft a sub-form created |
| `utils/session-expired.js` | app HTTP interceptor |
| `utils/htmx-globals.js`, `modal-lifecycle.js`, `auto-submit.js` | not needed |

## Plan

- [x] This design.
- [x] `SaveStatus` and `FieldSaveStatus` in `@health-ri/ui`, with stories and tests.
- [ ] Server: draft save that stores and reports, `If-Match` and `412` on `PUT /resources/{id}`.
- [ ] Decide how a published record is edited (see the open question above).
- [ ] `DraftAutosaveService` with direct unit tests (queue, skip-unchanged, stale answer, `412`,
      failure and retry), and the violation-to-field mapping in `@health-ri/shacl-form`.
- [ ] Wire it into `resource-editor`, taking its submit and validation state out of the
      component, with a Playwright spec: type, see "Saved", reload, the value is there.
- [ ] Port the controls one at a time, starting with `TagInput` (repeatable text) and
      `OptionPicker` (choices from a vocabulary).
