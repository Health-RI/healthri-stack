# @health-ri/search-builder

The framework-agnostic half of the faceted search both client apps use; the Angular UI over it is
`@health-ri/search-builder-ui`.

- **Fields** (`filter-field.ts`) - `mergeFilterFields` turns several schemas' property shapes into
  one `FilterField` per property path. Declarations merge as constraints (an aspect one leaves out
  agrees with anything; only declarations that can't all hold are a conflict, and fall back to
  plain text). `federated-catalog-server` merges a catalog's sources by the same rule; both are
  tested against `fixtures/shape-merge.json`.
- **Facet kinds** (`facet-kind.ts`) - `deriveFacetWidget` decides from a field's SHACL alone what
  kind of value it takes, and `facetKindOf` whether it is filtered by picking values or by a range.
  The server decides the same and refuses a search that filters a field the wrong way; both are
  tested against `fixtures/facet-kinds.json`.
- **Ranking** (`facet-fields.ts`) - `splitFacetFields` puts the most prominent fields in the panel
  and the rest under "More filters": fields in use first, then by `sh:order`, values-or-range before
  free text, required fields, how many schemas or sources declare them, and name. `fieldLabel` and
  `shortIri` are how a field and an IRI value read.
- **The search** (`facet-search.ts`) - `FacetSearch` (text plus selections) with immutable
  changes (`toggleValue`, `setRange`, `withText`, `clearField`), and its URL form
  (`facetSearchToQueryParams` / `facetSearchFromQueryParams`; a malformed parameter is skipped).
- **SPARQL for a Metadata Point** (`facet-sparql.ts`) - the Metadata Point client compiles its own queries
  against its own endpoint (a catalog's are compiled on its server, in `compile.rs`, by the same
  rules): the search, a facet's values, a number field's bounds, and which fields are in use. A
  value read from a URL that isn't valid for its field is left out rather than breaking the query.
- **SPARQL terms** (`sparql-value.ts`) - escaping a string literal, an IRI or a typed literal.

Run `pnpm nx test search-builder` for the unit tests.
