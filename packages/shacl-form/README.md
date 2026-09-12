# shacl-form

Framework-agnostic parsing of a SHACL shape into a flat, renderable form model, and
serialization of the resulting values back into a Turtle document. Used by
`fair-data-point-client`'s `resource-editor` (milestone 7) to replace a raw-Turtle textarea with
form fields generated from the resource's own schema — see that app's `TODO.md`.

## Widget selection

`deriveWidget` picks a widget per property in this order:

1. A recognized `dash:editor` hint on the property shape, if present.
2. Otherwise, a fallback chain read from the plain SHACL constraints: `sh:in` -> select,
   `xsd:boolean` -> boolean, `xsd:date`/`xsd:dateTime` -> date, any other `sh:datatype` -> text,
   `sh:nodeKind sh:IRI` alone -> uri, otherwise text.

This is a direct port of the approach in
[`Health-RI/fairdata-form`](https://github.com/Health-RI/fairdata-form)'s
`app/schemas/importers/widgets.py` (`derive_widget`), chosen over
[`Health-RI/FAIRDataPoint-client`](https://github.com/Health-RI/FAIRDataPoint-client)'s Vue
`SHACLFormParser`, which requires a `dash:editor` hint on every property and silently drops any
field without one. No schema in this repo carries a `dash:editor` triple today, so that approach
would render every existing schema's form empty.

## Deliberately deferred

Checked against every schema actually used in this repo (`tools/seed-data/fixtures/schemas/`):
none of them use `sh:node`/`sh:class` (nested sub-shapes), `sh:group` (section grouping), `sh:and`
(shape composition), or language-tagged literals. Building support for these now would be
speculative, so `PropertyShape` stays flat — a property using one of these constructs still gets
a row (falling back to a plain text widget) rather than being dropped, but the sub-form/grouping/
language axes themselves aren't implemented yet. `PropertyShape.editor` still records a
`BlankNodeEditor` hint verbatim if present, so a later pass can add real sub-form support without
reparsing.

## Running unit tests

Run `nx test shacl-form` to execute the unit tests via [Jest](https://jestjs.io).
