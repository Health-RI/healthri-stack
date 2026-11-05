# @health-ri/search-builder-ui

The Angular half of the faceted search, shared by the client apps. `@health-ri/search-builder`
stays framework-agnostic (the facet model, the URL form of a search, merged fields and their
ranking, SPARQL for a FAIR Data Point); this package is the UI over it, styled after the national
Health Data Catalogue (catalogus.healthdata.nl).

- **`FacetPanel`** (`sb-facet-panel`) - the whole panel: a free-text box, one facet per field, the
  most prominent fields shown and the rest under "More filters" (with a box to find one by name
  when there are many). Presentational: it takes `fields`, `search` and `source`, and emits the
  whole new search on every change (the text when submitted); the app keeps the search (both apps
  keep it in the URL) and runs it.
- **`ValuesFacet`** (`sb-values-facet`) - a field filtered by picking values: an accordion row
  with the picked values as removable chips, opening to a checkbox list with a box to narrow it.
  Values the schema fixes (`sh:in`, a boolean's yes/no) are offered as they are; any others are
  asked of `source` only when the row is first opened.
- **`RangeFacet`** (`sb-range-facet`) - a date field's from/to dates, or a number field's two
  inputs and a two-thumb slider between the field's smallest and largest value.
- **`SearchSummary`** (`sb-search-summary`) - "N resources" and "Clear all filters", above the
  results.
- **`FacetValueSource`** - the only thing the app supplies: what a facet offers (a field's values,
  narrowed by text, and a number field's bounds), from one FAIR Data Point's triple store or a
  federation of them.

The package knows nothing of any server: `fair-data-point-client` answers `FacetValueSource` with
SPARQL against its own endpoint, `federated-catalog-client` with the catalog's
`/api/search/facet-values`.

Run `pnpm nx test search-builder-ui` for the unit tests.
