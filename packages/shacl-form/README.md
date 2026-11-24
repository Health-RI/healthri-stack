# shacl-form

Framework-agnostic parsing of a SHACL shape into a flat, renderable form model, and
serialization of the resulting values back into a Turtle document. Used by
`fair-data-point-client`'s `resource-editor` (milestone 7) to replace a raw-Turtle textarea with
form fields generated from the resource's own schema — see `docs/development/fair-data-point/remaining-work.md`.

## Widget selection

`deriveWidget` picks a widget per property in this order:

1. A recognized `dash:editor` hint on the property shape, if present.
2. Otherwise, a fallback chain read from the plain SHACL constraints: `sh:in` -> select,
   `xsd:boolean` -> boolean, `xsd:date`/`xsd:dateTime` -> date, any other `sh:datatype` -> text,
   an IRI node kind (`sh:IRI`, `sh:BlankNodeOrIRI`, `sh:IRIOrLiteral`) or an `sh:class` -> uri,
   otherwise text.

This is a direct port of the approach in
[`Health-RI/fairdata-form`](https://github.com/Health-RI/fairdata-form)'s
`app/schemas/importers/widgets.py` (`derive_widget`), chosen over
[`Health-RI/FAIRDataPoint-client`](https://github.com/Health-RI/FAIRDataPoint-client)'s Vue
`SHACLFormParser`, which requires a `dash:editor` hint on every property and silently drops any
field without one. No schema in this repo carries a `dash:editor` triple today, so that approach
would render every existing schema's form empty.

## Nested records

A property whose value is a record of its own (a dataset's publisher, its contact point) is not a
text field. The two profiles this repo serves say so differently: Health-RI points the property at
a node shape (`dct:publisher sh:node hri:AgentShape`), DCAT-AP names a class
(`dct:publisher sh:class foaf:Agent`) that its own node shapes describe. `parseNestedShapes`
resolves either to a `NestedShape`: the record's fields, and the class to type it as (the node
shape's `sh:targetClass`, else the `sh:class`). The form edits such a property as a list of
`NestedEntry` records, each with its fields and an optional web address of its own (an
organisation's ROR id); `valuesToRdf` writes each as that address, or a blank node, typed and
holding its fields. A record typed with the node shape's class and carrying its fields satisfies
both profiles' constraints, which a line of text never did.

- One level deep: a record's own fields are plain fields; a record inside a record is entered as a
  web address.
- When editing, a stored record is matched by its position among the property's values (blank
  nodes get new labels on every parse), changed in place, and keeps any property the form has no
  field for. A record taken out of the form is removed with its description.
- A class no node shape describes (DCAT-AP's `dct:RightsStatement`, `eli:LegalResource`) is a
  reference, not a record: entered as a web address, and written with `<address> a <class>`, which
  is what an `sh:class` constraint checks.

## Deliberately deferred

`sh:group` (section grouping), `sh:and` (shape composition) and language-tagged literals are not
represented. A property using one of these still gets a row (falling back to a plain widget)
rather than being dropped.

## Running unit tests

Run `nx test shacl-form` to execute the unit tests via [Jest](https://jestjs.io).
