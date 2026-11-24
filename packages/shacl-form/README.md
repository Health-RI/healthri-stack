# SHACL form

Turns a metadata schema into a form, and a record into something a person can read. A schema
says which fields a record has (a title, a publisher, a licence) and what each may hold; this
package reads that, picks the right kind of input for each field, and turns what the user filled
in back into a record the server can check against the same schema.

The FAIR Data Point uses it for the record form, so a new schema gets a working form without
anyone writing one, and for the page that shows a record. The package is called
`@health-ri/shacl-form`; it has no Angular code, so any app can build its own form on it.

## What it does

| Step                        | What happens                                                                                                                                                                       | In code                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Read the schema**         | The schema (SHACL, in Turtle) becomes a flat list of fields, one per property.                                                                                                     | `parsePropertyShapes`                                              |
| **Choose an input**         | Each field gets a kind of input: text, a choice from a list, yes/no, a date, or a web address.                                                                                     | `deriveWidget`                                                     |
| **Fill in from a record**   | When editing, the record's current values are put into the fields.                                                                                                                 | `valuesFromRdf`                                                    |
| **Write the record**        | What the user entered becomes a Turtle document again.                                                                                                                             | `valuesToRdf`                                                      |
| **Records inside a record** | A field whose value is a record of its own, such as a publisher or a contact point, becomes a small sub-form.                                                                      | `parseNestedShapes`                                                |
| **Which kind of record**    | A schema can describe several kinds (a catalogue, a dataset, a distribution). Lists them in a sensible order, and tells which kind an existing record is, so the right form opens. | `describeTargetClasses`, `rankTargetClasses`, `detectResourceType` |
| **Required or optional**    | Splits the fields into those that must be filled in and those that need not be, and counts how many required fields are still empty.                                               | `groupShapes`, `countMissingRequired`                              |
| **Show a record**           | Builds the read-only view of a record: each field with its values, records inside it unfolded, and each value shown by its name.                                                   | `buildResourceView`                                                |
| **Readable names**          | Makes a name a person can read from a web address when nothing better is known: `…/access-right/NON_PUBLIC` reads "Non public". Codes such as `HEAL` stay as they are.             | `readableName`                                                     |

## How it chooses an input

It takes the first rule that fits:

1. The schema names an editor for the field (a `dash:editor` hint): use that.
2. The field may only hold a fixed list of values (`sh:in`): a choice from that list.
3. It holds yes or no (`xsd:boolean`): a yes/no input.
4. It holds a date or a date and time (`xsd:date`, `xsd:dateTime`): a date input.
5. It holds any other kind of literal value (another `sh:datatype`): a text input.
6. It holds a reference (an IRI node kind, or an `sh:class`): a web-address input.
7. Anything else: a text input.

So no field ever disappears: a schema that says little still gets a text input for each property.

## Records inside a record

Some fields hold a record of their own: a dataset's publisher is an organisation with a name and a
web address, not a line of text. The form shows such a field as a list of small records, each with
its own fields and, optionally, a web address that identifies it (an organisation's ROR id). Saved,
each is written as that address or as an anonymous node, with its type and its fields. That
satisfies both profiles this repo serves, which a line of text never did.

- **One level deep.** The fields of a record inside a record are plain fields; a record deeper down
  is entered as a web address.
- **Editing keeps what the form doesn't know.** A stored record is matched by its position among
  the field's values, changed in place, and keeps any property the form has no field for. A record
  removed in the form is removed with everything it said.
- **Some classes are a reference, not a record.** When no shape in the schema describes a class
  (DCAT-AP's `dct:RightsStatement`, `eli:LegalResource`), the field is a web address, written as
  `<address> a <class>`: exactly what the schema checks.

## What it doesn't do (yet)

Grouping fields into sections (`sh:group`), combining shapes (`sh:and`) and text in more than one
language (language-tagged literals) are not supported. A field that uses one of them still gets a
plain input instead of being left out.

## Tests

```
pnpm nx test shacl-form
```

## Details for maintainers

- **Why this way of choosing inputs.** It is a port of `derive_widget` in
  [fairdata-form](https://github.com/Health-RI/fairdata-form) (`app/schemas/importers/widgets.py`).
  The Vue client of the reference FAIR Data Point
  ([FAIRDataPoint-client](https://github.com/Health-RI/FAIRDataPoint-client), `SHACLFormParser`)
  needs a `dash:editor` hint on every property and silently drops any field without one. No schema
  in this repo has those hints, so that approach would show every form empty.
- **How the two profiles describe a record inside a record.** Health-RI points the property at a
  node shape (`dct:publisher sh:node hri:AgentShape`); DCAT-AP names a class
  (`dct:publisher sh:class foaf:Agent`) that its own node shapes describe. `parseNestedShapes`
  resolves either to a `NestedShape`: the record's fields, and the class to type it as (the node
  shape's `sh:targetClass`, else the `sh:class`). The form edits it as a list of `NestedEntry`.
- **Matching by position.** Blank nodes get new labels on every parse, so a stored record can only
  be matched by its position among the property's values.
- **History.** It replaced the raw-Turtle text box of the FAIR Data Point's record editor
  (milestone M7 in the FAIR Data Point's remaining work).
