# Metadata Point: importing a file of many records

How the Metadata Point imports a Turtle file of many records, as one record each.

A Turtle file can describe many records (datasets, series, data services, distributions). The
Metadata Point's one-at-a-time create flow stores a whole document as a single record named after one node,
so a file of many records used to come out as one record, titled after whichever node nothing
pointed at. Importing splits the file instead: one record per record node, each with the parts it
holds. Making a resource is one page, `/resources/create`, with two tabs: **Fill in a form** (the editor,
with its Raw Turtle box) and **Import a file** (`?mode=import`, kept in the address so reload and
the back button work). Both panels stay mounted, so switching loses neither what was typed nor what
was read. Every link that says "New resource" therefore reaches the import too; `/resources/import`
redirects to `/resources/create?mode=import`, and the schema-scoped
`/schemas/:schemaId/resources/create` still opens the form alone.

When the Raw Turtle box holds more than one record, the form says so and offers "Review them as an
import": it hands the text to the import (`ResourceImportService.startFromText`) and navigates with
a handover flag in the navigation state, so the import keeps what it was given instead of starting
over. Whether to start over is decided by the routed page (`ResourceCreate`) in its constructor, the only
moment the navigation that brought the person there is still current; a back-button return and a
handover keep the import, anything else starts it over. The count comes from `POST /resources/import/outline`, which splits without checking or
saving and is cheap enough to ask a pause after each keystroke.

A new record that does not meet its schema is never published as it is, from either tab: the form's
"Save as a draft anyway" calls `POST /resources/draft?force=true`, and the import's "create anyway"
is always a draft. (Saving an _edit_ anyway still updates the record in place.)

## What counts as a record

The schemas decide, so there is no list to maintain (`record_split.rs`, `RecordRules::from_schemas`):

- A class is a **record class** when the latest version of some non-abstract schema targets it
  (`sh:targetClass`) and no schema embeds it. A schema embeds a class when a property shape reaches
  its shape through `sh:node`: Health-RI embeds `foaf:Agent`, `vcard:Kind`, `spdx:Checksum`,
  `dct:PeriodOfTime`, and says a distribution is a record of its own (`dcat:distribution` is
  `sh:nodeKind sh:IRI`).
- A **property is embedding** when its property shape has a `sh:node`, whether or not the shape it
  points at names a class. Health-RI's `adms:identifier` and `prov:qualifiedAttribution` point at
  shapes that name none, so the property is what keeps those values from becoming records.
- A node is a **record** when it has a record class, says something beyond its type, and no
  embedding property points at it. A blank node counts only when nothing points at it.
- Everything else a record reaches that the file describes is a **part** and is copied into the
  record's document, so a part shared by several records ends up in each of them. A link to another
  record stays a link.
- Described nodes that no record reaches are reported as left out, never dropped silently.

A schema family that only uses `sh:class` (DCAT-AP) says nothing about embedding, so the union of
all schemas is used: Health-RI's `sh:node`s still apply when DCAT-AP is present.

## Checking and saving

- `POST /resources/import/outline` (Turtle in) answers with only how many records the text holds.
- `POST /resources/import/preview` (Turtle in) answers with the plan and saves nothing: each record
  with its title, IRI, types, the schemas whose target classes include one of its types and how it
  fares against each, whether a published record already has that IRI, and its parts.
- `POST /resources/import` (JSON: the same file, `draft` or `published`, and per record the
  schemas to check it against) re-reads the file and works the records out again; the preview is
  never trusted. Each record is its own transaction, through the same `resources::insert_resource`
  that a single create uses, so one failure never undoes another.
- A record that does not conform is refused unless the choice says `anyway`, which saves it as a
  draft linked only to the schemas it does conform to (the single create's `force`).
- A published record already describing the IRI is never overwritten (there is no edit history to
  fall back on); the record is reported as already existing.
- `DELETE /resources/import/{batch_id}` removes what an import created that is still an unedited
  draft and owned by the caller. Published and edited records stay, and the answer counts them.

A record is checked together with a typed stand-in for each record it links to, so a schema's
`sh:class` check on a link (DCAT-AP's `dct:source`, `dcat:distribution`) finds a node of that class.
Problems the check reports about a stand-in are dropped: that record is checked in its own document.

## Limits and what it does not do

- At most 200 records per file (`MAX_IMPORT_RECORDS`). The plan is therefore a bounded list and is
  not paged (see the "Lists are paged on the server" rule in `AGENTS.md`, which exempts bounded
  lists); a bigger file is refused with a message saying to split it.
- Request bodies are axum's default 2 MB.
- No update of an existing record, no import of Turtle that has no schema-targeted type.
- A dangling reference (a link to an IRI the file does not describe) is not reported: a link to an
  external vocabulary term looks the same.

## Tests

- `record_split.rs` unit tests, including the Health-RI project's own `knownGood.ttl`
  (`tests/fixtures/known-good.ttl`, at c61ccb2) against the seeded Health-RI and DCAT-AP schemas.
- `tests/resource_import.rs` drives the real router over a real Postgres; it is `#[ignore]`d so
  `cargo test` needs no database. Run it with a Postgres it may create databases on:

  ```
  DATABASE_URL=postgres://user:password@localhost:5432/postgres \
    cargo test -p metadata-point-server --test resource_import -- --ignored
  ```

- `apps/metadata-point-client/e2e/resource-import.spec.ts` for the page.
