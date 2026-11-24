# Form workspace and layout

How the record editor can take over the layout of
[fairdata-form](https://github.com/Health-RI/fairdata-form): a workspace with a menu of record
types, a list per type, and a single scrolling form split into sections with an index beside it.
It also covers how a form is laid out without fairdata-form's Wagtail CMS layer.

!!! info "Status"
    Design, not built. It builds on [Forms and autosave](forms-autosave.md), which splits
    presentation, saving and validation feedback; this page is about the layout around them.

## What fairdata-form has, and what is here

| fairdata-form | Here today |
|---|---|
| A workspace shell: a sidebar menu of shapes (main shapes, then supporting ones), a sticky header, the page | One top header (Catalogue, Schemas) for everyone, signed in or not |
| A list page per shape, filtered to the user's own objects | The catalogue, filterable by type and by `mine` |
| Choosing what to make from the menu | A "choose a type" step in the editor: six main types up front, the rest under "supporting types" (`describeTargetClasses`) |
| One scrolling form, sections in an authored order, a sticky section index on the right with an error count per section | One form split into "Required" and "Optional", a list of validation issues on the right |
| Related objects edited in a drawer, which stacks; value objects of two or three fields inline | Nested records (`fdp-nested-field`) inline, one level deep |
| Supporting objects edited in a detail panel beside their list | Every record on its own page |
| The layout authored in Wagtail: sections, order, labels, help texts, translations, widget per field, menu order | Nothing authored: field order from `sh:order`, labels from `sh:name`, widgets from `dash:editor` |

Most of the left column is presentation and can be ported as components. The last row is the one
that needs a decision, below.

## The workspace

The workspace is for people who edit records. The public catalogue keeps its own layout: a visitor
reading a published record needs no menu of types to make.

```text
+--------------+----------------------------------------------+----------------+
| type menu    | header: breadcrumbs, save status, user       |                |
|  Datasets    +----------------------------------------------+ section index  |
|  Catalogues  | Dataset: "Heart failure cohort"              |  General    2  |
|  Distrib.    |                                              |  Access        |
|  Services    | ## General                                   |  Coverage      |
|  ----------  |   Title ............ [Saved]                 |  Contact       |
|  Agents      |   Description                                |                |
|  Contacts    | ## Access                                    |                |
|              |   ...                                        |                |
+--------------+----------------------------------------------+----------------+
```

- **Type menu (left).** The main record types, then the supporting ones, each opening the list
  of the user's records of that type. Its entries come from the layout (see below) and fall back to
  today's ranking (`describeTargetClasses`) when there is none, so a schema without a layout still
  gets a menu.
- **List per type (centre).** The existing paged `GET /resources` with `type` and `mine=true`; no
  new endpoint. A main type's row opens its form page; a supporting type's row opens a compact
  form in a detail panel beside the list, as in fairdata-form's secondary interaction.
- **Form page.** Sections in order as one form, each with its title and description. The index on
  the right is sticky, scrolls to a section, highlights the one in view, and counts the problems in
  each. That count comes from the same SHACL report the [autosave](forms-autosave.md) returns,
  mapped to a field and from the field to its section. It replaces today's issue list.
- **Drawer.** A related record (a reference to another record: a distribution, a publisher with
  an identifier of its own) is chosen from a picker or created in a drawer over the form, and
  drawers stack. A small value object without a record of its own (a period of time, a checksum)
  stays inline, as `fdp-nested-field` does now.
- **Narrow screens.** The theme has one breakpoint (`breakpoints.$wide`) and the workspace keeps
  to it: below it the menu is an overlay, the section index a dropdown above the form, and a detail
  panel or drawer takes the whole screen.

### Components

All presentational, for `@health-ri/ui`, each with a story and an all-states story:

| Component | What it does | Who decides what goes in it |
|---|---|---|
| `SideNav` | collapsible menu of grouped links, an overlay on narrow screens | the app, from the layout |
| `SectionIndex` | sticky anchors, the section in view, a count chip per section | the app gives sections and counts |
| `Drawer` | a panel over the page, stackable, focus kept inside, Escape closes | the app opens and closes it |
| `DetailPanel` | the list/detail split: empty, loading or loaded, beside the list or over it | the app gives the selection |
| `SaveStatus`, `FieldSaveStatus` | done, see [Forms and autosave](forms-autosave.md) | the autosave service |

## Laying out the form without a CMS

In fairdata-form the layout is a Wagtail page per shape: sections and fields as stream blocks,
labels and help per locale, a widget per field. Most of that has a standard place in SHACL itself,
in the same vocabulary `@health-ri/shacl-form` already reads:

| Wagtail (fairdata-form) | SHACL and DASH |
|---|---|
| a section with a title and description | an `sh:PropertyGroup` with `rdfs:label` and `rdfs:comment`, its place by `sh:order` |
| a field in a section | `sh:group` on the property shape |
| order of the fields | `sh:order` on the property shape |
| label and description, per language | `sh:name` and `sh:description`, one literal per language (`@nl`, `@en`) |
| widget per field | `dash:editor` (and `dash:viewer` for the record page) |
| binding on the field's identity `(node_class, path)` | a property shape with the same path, on a node shape targeting the same class |

Because a binding is by class and path, a layout is a SHACL document of its own beside the
schema, holding only presentation:

```turtle
ex:DatasetLayout a sh:NodeShape ;
  sh:targetClass dcat:Dataset ;
  sh:property [
    sh:path dct:title ; sh:group ex:General ; sh:order 1 ;
    sh:name "Titel"@nl, "Title"@en ;
    sh:description "De naam waaronder de dataset bekend is."@nl ;
    dash:editor dash:TextFieldEditor ] .

ex:General a sh:PropertyGroup ; rdfs:label "Algemeen"@nl, "General"@en ; sh:order 1 .
```

The form reads the schema and its layout as one graph. `mergeByPath` in `@health-ri/shacl-form`
already merges several property shapes for one path into one field; for a layout it must let the
layout win on presentation (name, description, order, group, editor) and never touch the
constraints.

### Where a layout lives

A layout is versioned, drafted and released like a schema, by the same people (the
`schema-curator` role), so it reuses the registry's draft, release and compare machinery. But it
is **not a schema**: a record is never linked to it or validated against it. So it is stored as
its own kind next to schemas, and the server keeps the two apart:

- A layout may hold only presentation predicates (`sh:group`, `sh:order`, `sh:name`,
  `sh:description`, `dash:editor`, `dash:viewer`, `sh:PropertyGroup` and its labels, and the menu
  terms below). A `sh:minCount`, `sh:datatype` or any other constraint is refused, so a layout can
  never change what a valid record is.
- A layout refers to a schema family. Releasing it checks every class and path it binds against
  that schema's current version, and lists the ones the schema no longer has. That is
  fairdata-form's drift report, done once at release instead of on every import.
- A field the layout does not mention still appears, in a last section ("Other fields") in schema
  order. A layout can be partial, and a new schema version never hides a field.

### What SHACL does not cover

- **The menu.** Whether a type is a main or supporting entry, and in which order: a few terms of
  our own on the node shape (namespace to be decided).
- **Explanation pages.** fairdata-form's longer help pages are content, not schema. A layout links
  to one (`rdfs:seeAlso`); where the text lives is open (these docs, the portal's content, or a
  small store of its own).
- **Translation workflow.** Several `sh:name` literals per field hold the translations, but there
  is no review flow like wagtail-localize. Editing a layout's Turtle is the workflow until there is
  an editor.
- **Authoring by non-technical editors.** Wagtail lets an editor drag fields between sections.
  Here that needs a layout editor in the client (step 5 below); until then a curator edits the
  Turtle, as for a schema.

## Open questions

- **One record, several schemas.** A record is edited against every schema it meets. Is a
  layout bound to one schema family, or to a record type across schemas? Binding on class and
  path allows the second; then the open question is only which layout wins when two cover the
  same field.
- **Where the workspace sits.** A separate area for signed-in editors (`/workspace`), or the
  existing pages gaining the shell when someone signs in.
- **Published records.** The same open question as in [Forms and autosave](forms-autosave.md):
  how a published record is edited without publishing every change.

## Plan

1. `SideNav`, `SectionIndex`, `Drawer` and `DetailPanel` in `@health-ri/ui`, with stories.
2. `@health-ri/shacl-form`: read `sh:group`, `sh:PropertyGroup` and `sh:description`; group a
   form's fields into sections, falling back to today's Required/Optional split when nothing is
   grouped; let a layout win on presentation in `mergeByPath`.
3. The workspace in `fair-data-point-client`: type menu, list per type, the form page with
   sections and the index, on today's save; autosave once the server supports it. A Playwright spec
   per flow.
4. Layouts on the server: their own kind next to schemas, presentation predicates only, the
   check at release, served with the schema to the form. A first layout for the Health-RI schema,
   following fairdata-form's authored Dataset mapping.
5. A layout editor in the client: drag fields between sections, edit labels per language, with a
   preview of the form it gives.
