# Search builder UI

The filter panel you search records with, on the catalogue of the FAIR Data Point and on the
search page of the federated catalog: a search box, one filter per field, and above the results
how many there are and a way to clear all filters. It is styled after the national Health Data
Catalogue ([catalogus.healthdata.nl](https://catalogus.healthdata.nl)).

The package is called `@health-ri/search-builder-ui`. The rules it follows (which filters exist,
in which order, how a search is kept in the web address) come from the companion package, Search
builder (`@health-ri/search-builder`).

## What's in it

| Component          | What the user sees                                                                                                                                             | In code                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| **Filter panel**   | The whole panel: a box to search by text, the most useful filters, and the rest under "More filters", with a box to find a filter by name when there are many. | `FacetPanel` (`<sb-facet-panel>`)       |
| **Value filter**   | A filter where you pick values. It shows the chosen values as small labels you can remove, and opens to a list of checkboxes with a box to narrow the list.    | `ValuesFacet` (`<sb-values-facet>`)     |
| **Range filter**   | A filter for a date (from and to) or a number (two boxes and a slider with two handles, between the smallest and largest value there is).                      | `RangeFacet` (`<sb-range-facet>`)       |
| **Search summary** | "N resources" and "Clear all filters", above the results.                                                                                                      | `SearchSummary` (`<sb-search-summary>`) |

## What the app has to do

The panel only shows the search and reports every change; the app keeps the search (both apps keep
it in the web address) and runs it. The one thing the app has to supply is where a filter's values
come from, `FacetValueSource`: the values a field has, narrowed by what the user types, and a
number field's smallest and largest value.

The panel knows nothing about any server, so each app answers that differently:

- **The FAIR Data Point** asks its own triple store, with SPARQL against its own endpoint.
- **The federated catalog** asks its server (`/api/search/facet-values`), which asks every FAIR
  Data Point in the catalog.

## Tests

```
pnpm nx test search-builder-ui
```

## Details for maintainers

- **The panel's inputs and outputs.** `FacetPanel` takes `fields`, `search` and `source`, and
  emits the whole new search on every change; the search text only when it is submitted.
- **When values are fetched.** A value filter offers the values the schema fixes (`sh:in`, a
  boolean's yes and no) straight away. Other values are asked of `source` only when the filter is
  first opened.
- **Selector prefix.** Every component's selector starts with `sb`.
