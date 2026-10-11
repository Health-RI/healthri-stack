# @health-ri/search-builder-ui

The Angular half of the search builder, shared by the client apps. `@health-ri/search-builder`
stays framework-agnostic (filter rows, merged fields, SPARQL generation); this package is the UI
over it.

- **`FilterRowsState`** - the editable filter rows and the snapshot last submitted (add, update,
  remove, search, clear). A plain class, so each search builder owns its own instance.
- **`FilterRowsEditor`** (`sb-filter-rows-editor`) - the rows plus "+ Add filter", "Search" and
  "Clear". Presentational: it takes `rows`, `fields` and `suggest`, and emits what happened.
- **`FilterRowEditor`** (`sb-filter-row-editor`) - one field/operator/value row. Debounces the
  value-suggestion lookups it asks `suggest` for.
- **`ValueSuggester`** - `(fieldPath, prefix) => Observable<string[]>`. The only thing the app
  supplies: where existing values come from (one FAIR Data Point's triple store, or a federation).

The package knows nothing of any server. `fair-data-point-client` wires it to its own SPARQL
endpoint; the federated catalog's client will wire it to the catalog.

Run `pnpm nx test search-builder-ui` for the unit tests.
