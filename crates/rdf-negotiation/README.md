# rdf-negotiation

Generic `Accept`-header content negotiation between an RDF serialization and a JSON DTO, shared
by `fair-data-point-server` and `federated-catalog-server`.

Both servers have endpoints that can answer either with a stored/derived RDF document (Turtle,
N-Triples, N-Quads, TriG, RDF/XML, JSON-LD, or N3) or a JSON summary of the same resource,
depending on what the client's `Accept` header asks for. This crate is that negotiation logic,
factored out once so neither server hand-rolls its own copy or depends on the other's error type:

- [`negotiate`](src/lib.rs) — negotiates between an RDF document and a JSON DTO, falling back to
  the JSON DTO when nothing else matches (no `Accept` header, `*/*`, or an explicit
  `application/json`).
- [`negotiate_rdf_only`](src/lib.rs) — the same negotiation for endpoints with no JSON DTO to
  fall back to (e.g. an ad hoc composition preview), returning the RDF verbatim instead.
- [`RDF_MEDIA_TYPES`](src/lib.rs) — the allowlist of RDF media types actually recognized, `pub`
  so `fair-data-point-server`'s SPARQL results endpoint (a separate content-negotiation problem:
  tabular query results, not a document) can fold it into its own allowlist rather than
  hand-maintaining a second copy of the RDF-format half of it.

Both functions are generic over the caller's own error type, so this crate depends on neither
server's `AppError`.

This crate has no DCAT-specific content — it's plain HTTP content negotiation via
[`shacl-validation`]'s RDF (re)serialization, usable by any endpoint that needs to choose between
an RDF and a JSON representation of the same resource. DCAT-AP vocabulary and the federated
dataset-search query template used only by `federated-catalog-server` live in the separate
[`dcat`](../dcat) crate instead.

[`shacl-validation`]: ../shacl-validation
