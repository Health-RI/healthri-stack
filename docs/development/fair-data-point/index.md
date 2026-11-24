# FAIR Data Point

`fair-data-point-client` and `fair-data-point-server`: a FAIR Data Point built around a registry
of versioned SHACL metadata schemas and RDF records validated against them.

## What it does

- **Schemas.** A schema is a SHACL document with a draft, a compatibility check and released
  versions. Creating a schema, editing a draft and releasing a version need the `schema-curator`
  (or `admin`) role; anyone can read them and compare two released versions.
- **Records.** A record describes one dataset and is edited against every schema it meets, in a
  form generated from the SHACL (`@health-ri/shacl-form`). The server validates every save; a
  draft record is visible only to its editors until it is published.
- **Open to anyone.** Published records, schemas and the FAIR Data Point's description of itself
  are readable without signing in, through the web client, the JSON API with content
  negotiation to RDF, and a bounded public SPARQL endpoint.

## Pages

- [Remaining work](remaining-work.md): the tracker, from the first milestones to the open backlog.
- [Reference FDP comparison](reference-comparison.md): how this server differs from the Java
  reference implementation, endpoint by endpoint.
- [Persona reviews](persona-reviews.md): six subagents that each review the app as one kind of
  user, and how to run them.
- [Forms and autosave](forms-autosave.md): how the record form saves a draft as the user types,
  where presentation, saving and validation feedback each live, and the port of fairdata-form's
  components.
- [Form workspace and layout](form-workspace.md): the workspace layout taken from fairdata-form
  (type menu, list per type, sections with an index, drawers) and how a form is laid out in SHACL
  instead of a CMS.

## In the code

- `apps/fair-data-point-server/src/lib.rs` lists every route, split into the public, open and
  protected routers.
- `tools/seed-data` fills a local instance with realistic records through the real API:
  `pnpm nx run seed-data:run`.
