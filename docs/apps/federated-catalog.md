# Federated catalog: design decisions

The design decisions behind the federated catalog, which searches across connected Metadata Points.

`federated-catalog-client` / `federated-catalog-server` (formerly `catalog-client` /
`catalog-server`) search across connected Metadata Points. A search built in the client is
distributed to every connected Metadata Point on demand, and the results are aggregated for the user. This
document records the decisions behind that design, so later work builds on them rather than
re-deriving them.

## Live federated querying, not harvesting

The catalog stores no metadata of its own. Its only durable state is the list of connected
sources (`metadata_point_sources`); every search is answered live by the Metadata Points themselves.

Health-RI's target architecture describes the national catalog _harvesting_ Metadata Point metadata. Live
querying is a deliberate departure from that. It keeps metadata with the data holder ("federatief
waar mogelijk", data sovereignty), and results are never stale. The costs are accepted:

- A search is as slow as the slowest Metadata Point within the timeout, and an unreachable Metadata Point's results are
  missing. The response therefore has to say, per Metadata Point, whether it answered (see the plan below).
- Results can't be ranked against each other across Metadata Points.

## Metadata-model agnostic

The catalog knows no metadata vocabulary: no DCAT, no DCTERMS, nothing hardcoded. It searches
with whatever fields the connected Metadata Points' SHACL schemas declare, and returns whatever resources
match. The Metadata Point is already schema-agnostic in the same way; DCAT appears there only as example
data (the seeded DCAT-AP and Health-RI schemas).

Nothing is added to the Metadata Point to make the catalog work. In particular, there is no marker on the Metadata Point side
for "the display label".

**Consequence for results:** with no vocabulary, the catalog can't know which property is a
resource's title. A result shows its IRI, the values of the fields the user searched on (each
named with its property shape's `sh:name`), and which Metadata Point it came from. If results turn out hard
to scan, the fallback option is a catalog-side setting where an admin picks the title property
per schema, stored in the catalog's own database, still without touching the Metadata Points.

The DCAT-specific code (the per-Metadata-Point DCAT `CONSTRUCT` template, `GET /api/catalog`'s
`dcat:Catalog` self-description, `DatasetSummary`, the free-text/`dcat:theme` search parameters)
and the `crates/dcat` crate it was the only user of were removed together with the structured
search that replaced them (step 6), not before, so search kept working in between.

## Structured search, not a SPARQL passthrough

The client sends the facet panel's search (free text and facets, step 8; filter rows before it)
as a structured search, a DTO defined in Rust like every other DTO in this repo. The server
validates it, turns it into SPARQL per Metadata Point, sends it out, and merges the answers.
`packages/search-builder` keeps the search's state and UI logic; the query compilation for a
catalog is on the server.

The alternative, forwarding browser-built SPARQL unchanged, would let any caller make the server
run arbitrary queries against every connected Metadata Point. The structured form also gives one place to
enforce limits and paging, and lets the query adapt to each Metadata Point's schemas. The existing raw
`/api/search/sparql` proxy gets restricted or removed at that point.

## Catalogs of catalogs are a supported feature

A connected source can be another federated catalog rather than a Metadata Point, matching Health-RI's
layering (data holder, knooppunt, national, EU). The existing hop limit and visited-path headers
(`x-gdi-federation-ttl`, `x-gdi-federation-path`) keep this bounded.

With no `dcat:Catalog` self-description, nesting works by a parent forwarding the structured
search to a child catalog, which distributes it to its own sources. Each connected source
therefore records whether it's a Metadata Point or a federated catalog. The same dataset reached through
two paths is merged by IRI, and the per-source status includes Metadata Points behind a nested catalog.

## Plan

One PR each, in this order:

1. Rename `catalog-*` to `federated-catalog-*` (selector prefix `fc`), and this document.
2. Per-source status in search responses (done) (answered, timed out, failed, skipped as a loop),
   concurrency and per-source result limits, and merging duplicates by IRI.
3. E2E setup with several Metadata Points and a nested federated catalog, so every later step ships with
   e2e coverage (done).
4. Managing connected sources: an admin page, health checks, and the source kind (Metadata Point or catalog)
   (done).
5. Search fields across Metadata Points: fetch and merge every Metadata Point's schemas (`mergeFilterFields` already
   handles conflicts), and move the search-builder components out of `metadata-point-client`
   into a shared library (done).
6. Structured search, with the DCAT-specific code and `crates/dcat` removed (done).
7. The catalog UI: the search page, results filterable by source, and the per-source status
   (done).
8. A faceted search panel after the national Health Data Catalogue's (catalogus.healthdata.nl), in
   both clients: one facet per field, values to pick from what really exists, date and number
   ranges, free text, "More filters", and the search kept in the URL (done).

### Step 2 as built

`/api/search` returns `{ results, sources }` (a `GET` with DCAT parameters in step 2, a structured
`POST` since step 6). `sources` has one entry per connected source
with a `status` of `answered`, `timed_out`, `failed` or `skipped_loop`, so a missing result can be
told apart from a source that simply didn't answer. `results` has one entry per dataset IRI, with
every source it was found at in `sources` (sorted). Work per search is bounded by
`FEDERATION_MAX_CONCURRENCY` (sources queried at once), `FEDERATION_MAX_RESPONSE_BYTES` (a larger
response counts as `failed`) and `FEDERATION_MAX_RESULTS_PER_SOURCE` (default and ceiling for the
`limit` parameter). The raw `/api/search/sparql` proxy returned SPARQL results and so had nowhere
to put per-source status; it was removed in step 6, and statuses of Metadata Points behind a nested catalog
are reported there.

### Step 3 as built

**SPARQL endpoints are public.** A catalog queries its sources on its own behalf and has no user
token to forward (a user's token is audience-scoped to the catalog, by design), so
`/api/search/sparql` is served without authentication on both `metadata-point-server` and
`federated-catalog-server`, via a `public_router()` kept apart from `protected_router()` so the
Keycloak middleware never wraps it. For a Metadata Point that exposes exactly what it publishes: only
published resources are indexed in the triple store. (For a catalog the public route started as
the SPARQL fan-out proxy; step 6 replaced it with the structured federation endpoints.)
Everything else, including all writes and a user's own `/api/search`, stays authenticated.

**E2E topology.** `federated-catalog-client`'s Playwright config starts, besides the app's own
catalog (the "parent", :8082), two extra Metadata Points (alpha :8091, beta :8092, own databases and
triple-store directories) and a nested catalog (:8093, own database). The parent's sources are
alpha and the nested catalog; the nested catalog's are alpha and beta. So alpha's datasets reach
the parent along two paths (and are merged), and beta's only through the nested catalog.
`e2e/federation.spec.ts` arranges its fixtures through the real APIs and removes the sources it
registered afterwards.

### Step 4 as built

A source has a `kind`, `metadata_point` or `federated_catalog`, chosen when it is added; `base_url` is unique
(registering a node twice answers `409`). The kind decides what a search sends the source: a SPARQL
query for a Metadata Point, the structured search itself for a nested catalog (step 6; in step 4 both were
sent SPARQL). The source's `endpoint_url` is where that goes (a Metadata Point's SPARQL endpoint, a
catalog's `/api/federation/search`), and the sources form suggests it from the base URL and kind.

Health checks are on request, not on a timer. `POST /api/sources/{id}/health-check` and
`POST /api/sources/health-check` (all sources) send each source a cheap request (a trivial `ASK {}`
to a Metadata Point, an empty search to a nested catalog, which gets an exhausted hop budget so it answers
for itself rather than probing its own sources), store `healthy`, `timed_out` or `failed` with the time, and return the updated rows. A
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
to a Metadata Point for this (the "nothing is added to the Metadata Point" decision above). `GET /api/search/fields`
sends each active source one `CONSTRUCT` for its `sh:NodeShape`s, their property shapes and the
`sh:in` list cells (resources and their data are not selected, only shapes), and returns the
merged fields plus the same per-source status as a search. A source that answers with no shapes
is `answered` but adds no fields; one whose answer isn't Turtle is reported `failed`. Results are
cached per set of active sources.

**The server reads and merges the shapes, once.** `fields.rs` reads each `sh:property` block that
has an IRI as its `sh:path` (path, name, datatype, node kind, `sh:in` values, and since step 8
`sh:order` and `sh:minCount`; sub-shapes, grouping and composition are ignored, as in the client's
form code), then merges by path. Where the declarations agree (since step 8, as constraints: see
"Step 8 as built"), the field behaves like the shape they describe together; where they can't all
hold, it still appears, as plain text, flagged `has_datatype_conflict`, with every source's own
declaration kept in `origins`. The result is sorted, so it doesn't depend on which
source answered first. A remote source can't stall the node: `sh:in` lists are capped and loops
are cut. This is on the server because step 6's structured search has to validate and compile a
filter against the same fields; merging in the client would have meant two implementations of the
conflict rule that could drift apart.

The client only renders the result. `SearchFieldsService` (`federated-catalog-client`) maps the
response to the `FilterField`s `@health-ri/search-builder`'s UI works with; the library's own
widget and operator choice stays presentation. A nested catalog is asked for its own merged
fields, which say who declares each one, so the merge sees the Metadata Points behind it as if they were
connected directly (step 6; the same Metadata Point reached twice counts once, by base URL; until step 8 the
request went to the nested catalog's search endpoint instead and failed, see "Step 8 as built").

**One shared UI library.** `packages/search-builder-ui` (`@health-ri/search-builder-ui`, prefix
`sb`) holds the Angular half of the search, next to the framework-agnostic
`@health-ri/search-builder`. It knows no server; the app supplies where values come from. Both
clients use it. In step 5 it held filter rows; since step 8 it holds the facet panel.

### Step 6 as built

**A search is structured, never SPARQL.** In step 6 `POST /api/search` took filter rows (a field,
an operator, a value); since step 8 it takes free text and facets instead (see "Step 8 as built").
`compile.rs` checks a search against the merged fields (step 5) and compiles it to SPARQL for the
Metadata Points, refusing it with a `400` and the reason when it is too big, names a field no
source declares, filters a field the wrong way, or has a value that isn't valid for its field.
Values are escaped as string literals, and the paths and datatypes that come from a _source's_
schemas are refused unless safe to embed, so nothing from outside can end up as query text. The
rule for how a field is filtered is also in the client's search builder; both are tested against
one shared table (`packages/search-builder/fixtures/facet-kinds.json`, `widget-operators.json` in
step 6) so they can't drift apart. A search that filters on nothing lists resources, up to the
per-source limit. The refused-search log line carries no values: a search can hold health terms.

**Results.** One result per resource IRI, merged across sources, with the values of each filtered
field (named with its `sh:name`) and `found_at`: the Metadata Points that have it, identified by
base URL, so the same Metadata Point reached along two paths is one origin. A schema is never a result: a
resource is an IRI subject that isn't a node shape (and since step 8, not a property shape or an
ontology header either). Each source asks for at most the per-source limit, so a search returns up
to that many per source.

**Nested catalogs get the search, not SPARQL.** A catalog source is sent the same structured
search at `POST /api/federation/search` (and asked for its fields at `POST
/api/federation/fields`); it validates and compiles it against its own sources and answers in the
same shape. These two are public, like a Metadata Point's SPARQL endpoint, since a parent has no user token
to send, and are kept out of the OpenAPI document as a private protocol between catalogs. They are
validated and bounded exactly like a user's search, and the hop budget and path headers still stop
catalogs registered with each other from looping. Because the answer is JSON, a nested catalog's
own sources come back as `children` of its status, so a failed Metadata Point behind a nested catalog is
visible. The raw `/api/search/sparql` proxy, `GET /api/catalog` and `DatasetSummary` are gone, with
`crates/dcat`, the SPARQL merging and the result cache that served them; `FIELDS_CACHE_TTL_SECS`
(formerly `DCAT_CACHE_TTL_SECS`) now only governs the cache of merged fields.

### Step 7 as built

`/search` is the catalog client's landing page (`/` redirects to it; `/sources` stays for admins).
It loads what can be searched from `GET /api/search/fields` and shows the shared search UI
(`@health-ri/search-builder-ui`: filter rows in step 7, the facet panel since step 8), which sends
a structured `POST /api/search`.

Each result shows its IRI, the values of the fields searched on (named by the schema) and the Metadata
Points it was found at. When results come from more than one Metadata Point, ticking and unticking a Metadata Point
shows or hides the results found only there; that is done in the browser over the results already
fetched, so it never re-runs the search. Below the results every source is listed with how it
fared, the Metadata Points behind a nested catalog indented under it, and a warning says the results may be
incomplete if any source didn't answer. A search the server refuses shows the server's reason.

Offering the values that exist and sharing a search as a link came in step 8. What the page still
does not do: page through more than the per-source limit.

### Step 8 as built

The search UI follows the national Health Data Catalogue (catalogus.healthdata.nl) instead of
filter rows, in both clients: a panel beside the results with a free-text box and one facet per
field, the most prominent fields shown and the rest under **More filters** (with a box to find a
filter by name when there are many), "N resources" and **Clear all filters** above the results, and
the whole search in the URL (`q` for the text, a `v` per picked value, an `r` per range; the Metadata Point
client adds a `schema` per selected schema), so a search survives a reload and can be shared as a
link. Every change runs the search straight away; the text runs when submitted.

**A facet is values or a range.** A field filtered by values (text, IRIs, `sh:in` lists, booleans)
opens to a checkbox list of the values that really exist, with a box to narrow it; values picked on
one field are alternatives (any may match), and different fields must all match. Dates and numbers
are filtered by a range, both ends included and either end open; a number field also gets a
two-thumb slider between its smallest and largest value. Which kind a field gets is decided from
its SHACL alone, the same way on both sides (`fixtures/facet-kinds.json`); unlike the resource
form, a `dash:editor` hint plays no part. An IRI value is shown by its last segment (`.../PUBLIC`
reads `PUBLIC`) with the full IRI beside it. A boolean reads yes/no.

**The search request.** `POST /api/search` takes `{ text?, facets?, limit? }`: `text` matches a
resource with any literal value containing it, ignoring case; each facet is
`{ kind: "values", field_path, values }` or `{ kind: "range", field_path, from?, to? }`. It is
refused with a `400` when there are more than 20 facets or more than 50 values on one, a value is
over 1000 characters, a field isn't declared, a field is filtered the wrong way, a range has no end,
a date isn't `YYYY-MM-DD` or a number isn't a decimal, or an IRI field gets something that isn't an
IRI. Picked values are compared as text (so a language tag or datatype doesn't stop a match), or as
IRIs on an IRI field. A date range compares the first ten characters of the value: a date field may
hold dates or date-times, with or without a time zone, which SPARQL won't always compare with each
other (the step-6 filter compared a date-time field with `"2024-01-01"^^xsd:dateTime`, which isn't a
valid date-time, so it never matched). A number range compares numbers.

**What a facet offers.** `POST /api/search/facet-values` takes `{ field_path, contains?, limit? }`
(at most 200, 100 when not given) and answers `{ values, complete, bounds, sources }`: the distinct
values every source has for the field, as text, merged and sorted, and whether that is all of them
(each Metadata Point is asked for one more than the limit to tell); for a number field, `bounds`
instead (the smallest and largest value). A nested catalog is sent the same request at
`POST /api/federation/facet-values`, public and bounded like the other two federation endpoints.
The panel asks lazily: a values facet only when it is first opened (and again, debounced, as the user
narrows it), a number range when it is shown. Values aren't narrowed by the rest of the search and
carry no counts: a count summed across sources would count a resource found at two of them twice.

**Which fields are shown first**, by what the schemas and the data say, since the catalog knows no
vocabulary to pick important fields by: a field some resource has a value for, before one none does;
then a field with an `sh:order` (lowest first); then a field with values to pick or a range, before
free text (which the text box already searches, and whose values make a poor list); then a field a
schema requires (`sh:minCount`); then one more sources declare; then by name. The first eight are
shown and the rest go under **More filters**, which opens by itself when one of its fields is
filtered on. None of the seeded schemas declares `sh:order` (or `sh:group`, which isn't read), so on
them the order comes from the data and the kinds of field: a schema that wants a say adds
`sh:order`. Whether a field is in use is one more query per Metadata Point (the properties its
resources have values for), sent alongside the schema query and cached with the fields; the
fields response marks each field `in_use`, read down through nested catalogs. The Metadata Point client asks
its own SPARQL endpoint the same, over the selected schemas' resources.

**Declarations merge as constraints.** A schema often declares the same property several times
(once per node shape, sometimes with nothing but a path), and step 5 called any difference a
conflict, which turned most of the seeded schemas' important fields (title, issued, modified,
access rights, licence) into plain text. Since step 8 the declarations of a property merge into
their conjunction: an aspect one leaves out agrees with anything, an IRI fits a blank node or IRI,
a literal fits a datatype, and a date and a date-time (or two kinds of number) are the same kind of
value. Only declarations that can't all hold (two datatypes of different kinds, node kinds with
nothing in common, different `sh:in` lists) are a conflict. On the seeded schemas that leaves one,
`dcat:endpointDescription` (a literal in one, an IRI in another). The catalog server and the Metadata Point
client merge by the same rule, tested against one shared table (`fixtures/shape-merge.json`).

**A schema is never a result.** A Metadata Point's SPARQL endpoint serves its schemas next to its
resources, and a property shape is usually an untyped IRI (only another shape's `sh:property`
points at it), so step 6's "not a `sh:NodeShape`" rule let hundreds of them into a search that
filtered on nothing (the landing view since this step). A result now isn't typed `sh:NodeShape`,
`sh:PropertyShape` or `owl:Ontology` and has no `sh:path`: schema-language constructs, not a
metadata vocabulary, decided by the subject alone so it holds however an endpoint arranges its
graphs.

**A fix to nested catalogs.** Every request to a source went to its registered `endpoint_url`,
which for a nested catalog is its `/api/federation/search`, so asking it for its fields (with an
empty body) always failed and fields declared only behind a nested catalog never appeared. A
catalog source is still registered with its search URL, and each operation is now sent to its own
path next to it (`.../federation/fields`, `.../federation/facet-values`), named in one place
(`CatalogOperation`) for the routes and the requests alike.

Later, optionally: showing results as they arrive rather than after every source answers; labels
for IRI values (read from the sources, if a vocabulary-free way to find them turns up);
ontology/SNOMED search through a terminology service.
