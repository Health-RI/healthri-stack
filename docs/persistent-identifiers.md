# Persistent identifiers as a record's identity

A dataset that already has a persistent identifier (PID) is registered under it: the PID, written
as one canonical IRI, is the subject of the record's RDF (`<https://doi.org/10.5281/zenodo.1>
a dcat:Dataset`). A dataset without one is given a `urn:uuid:` IRI of its own, as before. The
identifier is optional, and only `dcat:Dataset` records are offered it for now.

## Why a canonical form

`fair-data-point-server` refuses a second _published_ record for a subject IRI that another record
already describes (`resources::ensure_subject_unclaimed`), by comparing IRIs as strings. One DOI
can be written many ways, so every way has to come out as the same string, or the duplicate check
is easy to get around. The server canonicalises the subject of every record it stores
(`pid::canonical_subject`, used by `resource_summary::derive`), whatever route the record took: the
editor, the API or raw Turtle. The stored document keeps the IRI as it was written; the derived
`subject_iri` column holds the canonical one.

## Schemes

| Scheme  | Written as                                            | Canonical IRI (the subject)            | Resolves at                   |
| ------- | ----------------------------------------------------- | -------------------------------------- | ----------------------------- |
| DOI     | `10.x/y`, `doi:`, `doi.org`/`dx.doi.org` links        | `https://doi.org/10.x/y`, lower case   | the same                      |
| Handle  | `prefix/suffix`, `hdl:`, `hdl.handle.net` links       | `https://hdl.handle.net/prefix/suffix` | the same                      |
| ARK     | `ark:/NAAN/name`, or a link on any host               | `https://n2t.net/ark:/NAAN/name`       | the same                      |
| URN:NBN | `urn:nbn:cc:…`                                        | `urn:nbn:cc:…`                         | `https://nbn-resolving.org/…` |
| w3id    | `https://w3id.org/…`, `http://…`, or without a scheme | `https://w3id.org/…`                   | the same                      |

Rules worth knowing, each with a test vector:

- A DOI is a Handle whose prefix starts with `10.`: it is a DOI, never a Handle. DOI names are
  case-insensitive (ISO 26324), so the canonical DOI is lower case. A Handle's naming authority is
  lower-cased; its local name is case-sensitive and kept.
- An ARK's hyphens are not significant (the ARK specification), so they are dropped; a query string
  or fragment (`?info`) is not part of the identifier.
- Only printable ASCII is recognised; anything else is "not a PID" and its IRI is left alone.
- An IRI that is not a PID is never changed or given an identity.

## Where the rules live

`packages/pid` (`@health-ri/pid`) is the TypeScript implementation the client uses;
`apps/fair-data-point-server/src/pid.rs` is the Rust one the server uses. Both run against
`packages/pid/test-vectors.json`, so they cannot drift: a rule changes in both places and in the
vectors, or one side's tests fail. The client's `ResourceSubjectService` decides the subject of a
new record; the editor only shows the result.

## Adding a scheme

1. Add a recogniser to `packages/pid/src/lib/pid.ts` and the `PidScheme`/`PID_SCHEMES` entries.
2. Add vectors (recognised and refused) to `packages/pid/test-vectors.json`.
3. Mirror the recogniser in `apps/fair-data-point-server/src/pid.rs`.
4. Both test suites pass against the same vectors; add an e2e case in
   `apps/fair-data-point-client/e2e/dataset-pid.spec.ts`.

## Known limits and planned work

- **Squatting.** Anyone signed in can register a record under an identifier they do not own and so
  block the real owner, because the first published record wins. Today only the record's owner or
  an admin can edit or discard it, so a squatted record is cleared by an admin discarding it.
  _Planned:_ an admin "release identifier" action that frees the identifier from a record without
  deleting it, and so lets the rightful owner publish theirs. Verifying ownership against the
  registry (DataCite, Handle) is a separate decision, since it sends data to an external service.
- **Identifier is fixed at creation.** A PID is chosen when the record is created. Re-identifying
  an existing record would change its subject and every reference to it, so it is not offered.
- **Other identifiers.** A dataset can have several PIDs; only one is the subject, and the form
  does not yet record the others as `adms:identifier`, nor check them for duplicates.
- **Accession numbers** (EGA, BioProject, GEO, BioSamples via identifiers.org) are not yet a
  scheme.
- **URN:NBN resolver.** The international resolver (`nbn-resolving.org`) is used for the link; a
  country's own resolver may suit its identifiers better.
