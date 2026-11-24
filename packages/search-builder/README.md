# Search builder

The rules behind the filters you search records with: on the catalogue of the FAIR Data Point and
on the search page of the federated catalog. It decides which fields you can filter on, what kind
of filter each one gets, which filters come first, how a search is kept in the page's web address,
and, for a FAIR Data Point, the query that runs the search.

The package is called `@health-ri/search-builder`. It has no screens of its own: the filter panel
you see is the companion package, Search builder UI (`@health-ri/search-builder-ui`).

## What it does

| Part                    | What it decides                                                                                                                                                                                                                                                  | In code                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| **Which fields**        | Several schemas can describe the same field (a dataset's theme, say). They are merged into one filter per field. When the schemas disagree in a way that can't be reconciled, that filter falls back to plain text.                                              | `mergeFilterFields` (`filter-field.ts`)                            |
| **What kind of filter** | From the schema alone: pick values from a list (themes, a yes/no), or give a range (dates, numbers), or type text.                                                                                                                                               | `deriveFacetWidget`, `facetKindOf` (`facet-kind.ts`)               |
| **Which come first**    | The most useful filters are shown, the rest go under "More filters". Filters already in use come first, then the schema's own order, then lists and ranges before free text, then required fields, then those the most schemas or sources declare, then by name. | `splitFacetFields`, `rankFacetFields` (`facet-fields.ts`)          |
| **How names read**      | A filter's name and a value that is a web address, shown in a way a person can read.                                                                                                                                                                             | `fieldLabel`, `shortIri`                                           |
| **The search itself**   | The text you typed plus the filters you chose, changed one step at a time (tick a value, set a range, clear a filter), and written to and read from the web address, so a search can be bookmarked and shared.                                                   | `FacetSearch` and friends (`facet-search.ts`)                      |
| **The query**           | For a FAIR Data Point: the SPARQL that runs the search, finds a filter's values, a number field's smallest and largest value, and which fields are in use at all.                                                                                                | `facet-sparql.ts`                                                  |
| **Safe query text**     | Writing text, web addresses and typed values into a query safely.                                                                                                                                                                                                | `escapeSparqlStringLiteral`, `sparqlIriTerm`, `sparqlTypedLiteral` |

## What it doesn't do

It doesn't fetch anything or show anything. The app runs the queries and draws the panel. A web
address with a filter value that makes no sense for its field (edited by hand, say) is not an
error: that value is simply left out.

## The servers follow the same rules

The rules exist twice, once here and once on a server, and both are tested against the same
fixtures so they can't drift apart:

- **Merging fields.** `federated-catalog-server` merges a catalog's sources by the same rule;
  both are tested against `fixtures/shape-merge.json`.
- **Kind of filter.** The server decides the same and refuses a search that filters a field the
  wrong way; both are tested against
  `fixtures/facet-kinds.json`.
- **The query.** A FAIR Data Point client builds its own queries against its own endpoint. A
  federated catalog's queries are built on its server, in `compile.rs`, by the same rules.

## Tests

```
pnpm nx test search-builder
```

## Details for maintainers

- **How merging works.** Each schema's declaration of a field is treated as a constraint. An
  aspect one schema leaves out agrees with anything; only declarations that cannot all hold at once
  are a conflict.
- **Changes are immutable.** `toggleValue`, `setRange`, `withText` and `clearField` each return a
  new `FacetSearch`. The web-address form is `facetSearchToQueryParams` and
  `facetSearchFromQueryParams`; a malformed parameter is skipped.
- **Ranking uses `sh:order`** from the schema for the "schema's own order".
