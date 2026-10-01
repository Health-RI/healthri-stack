# dcat

DCAT-AP vocabulary and federated dataset-search query building, used exclusively by
`federated-catalog-server`.

`federated-catalog-server` federates dataset search across every registered FAIR Data Point by sending the
same SPARQL `CONSTRUCT` query to each one and merging the results into one flattened
`dcat:Catalog`. This crate holds the two pieces that make that query DCAT-AP-shaped instead of
generic RDF plumbing:

- [`vocab`](src/vocab.rs) — the DCAT-AP/DCTERMS vocabulary IRI constants (`dcat:Catalog`,
  `dcat:Dataset`, `dct:title`, ...) the federation queries and the aggregated catalog document
  are built from. Deliberately not exhaustive: only what `federated-catalog-server`'s current query shapes
  actually need, extended as new shapes require more terms rather than pre-declaring the whole
  vocabulary.
- [`query`](src/query.rs) — `build_dataset_construct_query`, the one CONSTRUCT template used both
  to build the aggregated catalog and to answer a search request, sent identically (modulo the
  per-source IRI) to every registered source. Free text is escaped as a SPARQL string literal;
  every other embedded value (the catalog's own IRI, a source's IRI, a theme IRI) is validated as
  a safe bare `<...>` reference rather than escaped, since none of them are meant to contain
  arbitrary characters in the first place.

`fair-data-point-server` (a leaf FAIR Data Point, not a federating aggregate) has no use for
either of these and does not depend on this crate. Generic RDF/JSON `Accept`-header content
negotiation — needed by both servers, but not DCAT-specific — lives in the separate
[`rdf-negotiation`](../rdf-negotiation) crate instead.
