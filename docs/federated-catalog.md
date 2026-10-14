# Federated catalog: design decisions

`federated-catalog-client` / `federated-catalog-server` (formerly `catalog-client` /
`catalog-server`) search across connected FAIR Data Points. A search built in the client is
distributed to every connected FDP on demand, and the results are aggregated for the user. This
document records the decisions behind that design, so later work builds on them rather than
re-deriving them.

## Live federated querying, not harvesting

The catalog stores no metadata of its own. Its only durable state is the list of connected
sources (`fdp_sources`); every search is answered live by the FDPs themselves.

Health-RI's target architecture describes the national catalog _harvesting_ FDP metadata. Live
querying is a deliberate departure from that. It keeps metadata with the data holder ("federatief
waar mogelijk", data sovereignty), and results are never stale. The costs are accepted:

- A search is as slow as the slowest FDP within the timeout, and an unreachable FDP's results are
  missing. The response therefore has to say, per FDP, whether it answered (see the plan below).
- Results can't be ranked against each other across FDPs.

## Metadata-model agnostic

The catalog knows no metadata vocabulary: no DCAT, no DCTERMS, nothing hardcoded. It searches
with whatever fields the connected FDPs' SHACL schemas declare, and returns whatever resources
match. The FDP is already schema-agnostic in the same way; DCAT appears there only as example
data (the seeded DCAT-AP and Health-RI schemas).

Nothing is added to the FDP to make the catalog work. In particular, there is no FDP-side marker
for "the display label".

**Consequence for results:** with no vocabulary, the catalog can't know which property is a
resource's title. A result shows its IRI, the values of the fields the user searched on (each
named with its property shape's `sh:name`), and which FDP it came from. If results turn out hard
to scan, the fallback option is a catalog-side setting where an admin picks the title property
per schema, stored in the catalog's own database, still without touching the FDPs.

The current DCAT-specific code (the per-FDP DCAT `CONSTRUCT` template, `GET /api/catalog`'s
`dcat:Catalog` self-description, `DatasetSummary`, the free-text/`dcat:theme` search
parameters) and the `crates/dcat` crate it's the only user of are removed together with the
structured search that replaces them, not before, so search keeps working in between.

## Structured search, not a SPARQL passthrough

The client sends the search builder's filter rows as a structured search, a DTO defined in Rust
like every other DTO in this repo. The server validates it, turns it into SPARQL per FDP, sends
it out, and merges the answers. `packages/search-builder` keeps the builder's state and UI logic;
the query compilation moves to the server.

The alternative, forwarding browser-built SPARQL unchanged, would let any caller make the server
run arbitrary queries against every connected FDP. The structured form also gives one place to
enforce limits and paging, and lets the query adapt to each FDP's schemas. The existing raw
`/api/search/sparql` proxy gets restricted or removed at that point.

## Catalogs of catalogs are a supported feature

A connected source can be another federated catalog rather than an FDP, matching Health-RI's
layering (data holder, knooppunt, national, EU). The existing hop limit and visited-path headers
(`x-gdi-federation-ttl`, `x-gdi-federation-path`) keep this bounded.

With no `dcat:Catalog` self-description, nesting works by a parent forwarding the structured
search to a child catalog, which distributes it to its own sources. Each connected source
therefore records whether it's an FDP or a federated catalog. The same dataset reached through
two paths is merged by IRI, and the per-source status includes FDPs behind a nested catalog.

## Plan

One PR each, in this order:

1. Rename `catalog-*` to `federated-catalog-*` (selector prefix `fc`), and this document.
2. Per-source status in search responses (done) (answered, timed out, failed, skipped as a loop),
   concurrency and per-source result limits, and merging duplicates by IRI.
3. E2E setup with several FDPs and a nested federated catalog, so every later step ships with
   e2e coverage (done).
4. Managing connected sources: an admin page, health checks, and the FDP-or-catalog source kind
   (done).
5. Search fields across FDPs: fetch and merge every FDP's schemas (`mergeFilterFields` already
   handles conflicts), and move the search-builder components out of `fair-data-point-client`
   into a shared library (done).
6. Structured search, with the DCAT-specific code and `crates/dcat` removed.
7. The catalog UI: the search page, results filterable by source, and the per-source status.

### Step 2 as built

`GET /api/search` returns `{ results, sources }`. `sources` has one entry per connected source
with a `status` of `answered`, `timed_out`, `failed` or `skipped_loop`, so a missing result can be
told apart from a source that simply didn't answer. `results` has one entry per dataset IRI, with
every source it was found at in `sources` (sorted). Work per search is bounded by
`FEDERATION_MAX_CONCURRENCY` (sources queried at once), `FEDERATION_MAX_RESPONSE_BYTES` (a larger
response counts as `failed`) and `FEDERATION_MAX_RESULTS_PER_SOURCE` (default and ceiling for the
`limit` parameter). The raw `/api/search/sparql` proxy returns SPARQL results and so has nowhere
to put per-source status; it is restricted or removed in step 6. Statuses of FDPs behind a nested
catalog arrive with the source kinds in step 4.

### Step 3 as built

**SPARQL endpoints are public.** A catalog queries its sources on its own behalf and has no user
token to forward (a user's token is audience-scoped to the catalog, by design), so
`/api/search/sparql` is served without authentication on both `fair-data-point-server` and
`federated-catalog-server`, via a `public_router()` kept apart from `protected_router()` so the
Keycloak middleware never wraps it. For an FDP that exposes exactly what it publishes: only
published resources are indexed in the triple store. For a catalog it is the fan-out proxy, bounded
by the hop limit, the concurrency and response-size limits, and the cache. Everything else,
including all writes and `/api/search` itself, stays authenticated.

**E2E topology.** `federated-catalog-client`'s Playwright config starts, besides the app's own
catalog (the "parent", :8082), two extra FDPs (alpha :8091, beta :8092, own databases and
triple-store directories) and a nested catalog (:8093, own database). The parent's sources are
alpha and the nested catalog; the nested catalog's are alpha and beta. So alpha's datasets reach
the parent along two paths (and are merged), and beta's only through the nested catalog.
`e2e/federation.spec.ts` arranges its fixtures through the real APIs and removes the sources it
registered afterwards.

### Step 4 as built

A source has a `kind`, `fdp` or `federated_catalog`, chosen when it is added; `base_url` is unique
(registering a node twice answers `409`). The kind records what sits behind the endpoint; the
fan-out treats both the same, since a nested catalog's SPARQL proxy answers like an FDP's. Nested
statuses (the FDPs behind a nested catalog) are not yet reported, because a catalog's proxy
returns SPARQL results with nowhere to put them; that arrives with structured search in step 6.

Health checks are on request, not on a timer. `POST /api/sources/{id}/health-check` and
`POST /api/sources/health-check` (all sources) send each source a trivial `ASK {}` (a nested
catalog gets an exhausted hop budget, so it answers for itself rather than probing its own
sources), store `healthy`, `timed_out` or `failed` with the time, and return the updated rows. A
search already reports how every source fared when it ran, so a background loop would add
configuration and traffic for little.

The catalog's result cache is now keyed by the set of active sources as well as the search, so
adding, removing or deactivating a source takes effect on the next search instead of after the
cache TTL.

The client's first real page is `/sources`, for the `admin` role (checked in the UI against
`Me.roles` with the role name next to the feature; the server enforces it): a table with each
source's kind and last health result, and add, edit, check, check-all and delete (with a
confirmation step, not `window.confirm`). Anyone else sees a notice and the page asks the server
for nothing.

### Step 5 as built

**Fields come from the sources' own schemas, over the public SPARQL endpoint.** Nothing is added
to an FDP for this (the "nothing is added to the FDP" decision above). `GET /api/search/fields`
sends each active source one `CONSTRUCT` for its `sh:NodeShape`s, their property shapes and the
`sh:in` list cells (resources and their data are not selected, only shapes), and returns the
merged fields plus the same per-source status as a search. A source that answers with no shapes
is `answered` but adds no fields; one whose answer isn't Turtle is reported `failed`. Results are
cached per set of active sources.

**The server reads and merges the shapes, once.** `fields.rs` reads each `sh:property` block that
has an IRI as its `sh:path` (path, name, datatype, node kind, `sh:in` values; sub-shapes, grouping
and composition are ignored, as in the client's form code), then merges by path. Where every
source agrees on datatype, node kind and allowed values, the field behaves like that shared shape;
where they don't, it still appears, as plain text, flagged `has_datatype_conflict`, with every
source's own declaration kept in `origins`. The result is sorted, so it doesn't depend on which
source answered first. A remote source can't stall the node: `sh:in` lists are capped and loops
are cut. This is on the server because step 6's structured search has to validate and compile a
filter against the same fields; merging in the client would have meant two implementations of the
conflict rule that could drift apart.

The client only renders the result. `SearchFieldsService` (`federated-catalog-client`) maps the
response to the `FilterField`s `@health-ri/search-builder`'s UI works with; the library's own
widget and operator choice stays presentation. A nested catalog answers for the FDPs behind it as
one source, so the origin of such a field is the nested catalog, not each FDP. Nothing renders the
fields yet: that is the search page in step 7.

**One shared UI library.** `packages/search-builder-ui` (`@health-ri/search-builder-ui`, prefix
`sb`) holds the Angular half of the search builder, next to the framework-agnostic
`@health-ri/search-builder`: `FilterRowsState` (the rows), `FilterRowsEditor` (rows plus
add/search/clear) and `FilterRowEditor` (one row). It knows no server; the app passes a
`ValueSuggester` for where existing values come from. `fair-data-point-client` now uses it, with
its filter-row component, spec and rows logic moved over.

Later, optionally: showing results as they arrive rather than after every source answers, and
ontology/SNOMED search through a terminology service.
