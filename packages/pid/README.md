# pid

Persistent identifiers (PIDs) as the identity of a record. `identify(input)` recognises what a
person pastes (a bare identifier, a `doi:`-style prefix, or a resolver link) and returns the scheme,
the one canonical IRI a record under it has as its subject, how people write it, and where it
resolves. `canonicalSubject(iri)` gives the IRI to compare a record's subject by.

Schemes: DOI, Handle, ARK, URN:NBN and w3id. Rules, limits and how to add a scheme are in
[`docs/persistent-identifiers.md`](../../docs/persistent-identifiers.md).

The same rules exist in Rust (`apps/fair-data-point-server/src/pid.rs`). Both are tested against
[`test-vectors.json`](test-vectors.json): a rule changes in both places, or a test fails.

Run `pnpm nx test pid` for the unit tests.
