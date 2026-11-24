# FAIR Data Point: remaining work

The implementation tracker for `fair-data-point-client` and the server endpoints it needed. It
started as the client's build-up plan (`apps/fair-data-point-client/TODO.md`); the milestones
below are kept as they were written when each landed, so read them as history, not as a
description of today's app (the FAIR Data Point now publishes to anyone without signing in, for
example). `danger` = to do, `note` = deferred or needs a decision, `success` = done.

## Background

This app was rebuilt from scratch against `fair-data-point-server`'s actual API, not ported from
`Health-RI/FAIRDataPoint-client` (the Vue client for the Java reference implementation). That
client's generic, bootstrap-config-driven entity tree and SHACL-form generator don't match what
our server exposes: a flatter **metadata schema registry** + **RDF resources validated against a
schema**, not an arbitrary nested DCAT catalog/dataset/distribution tree. See
[Reference FDP comparison](reference-comparison.md) for the server side of that difference.

## Milestones

??? success "M0. Auth-proving shell"
    - [x] `Header` component: app title/nav, log in / log out buttons via the injected `Keycloak`
          instance, current user fetched from `GET /api/me` once authenticated.
    - [x] `core/auth.guard.ts`: wraps `createAuthGuard` from `keycloak-angular`, redirects to
          Keycloak login when a protected route is hit unauthenticated.
    - [x] `core/me.service.ts` + `core/me.model.ts`: typed wrapper around `GET /api/me`.
    - [x] `shared/error-banner`: small reusable component for surfacing request failures inline
          (never `window.alert`/`confirm` — see `angular-keycloak-app` skill).

    **Status:** Done

??? success "M1. Read-only schema list + detail"
    The smallest real, demoable slice: browse what's in the schema registry. No writes, no
    SHACL-form generation — just `GET /metadata-schemas` and `GET /metadata-schemas/{id}`,
    including the RDF-vs-JSON content-negotiation trick (`Accept: text/turtle`) that every later
    RDF-returning endpoint reuses.

    - [x] `schemas/schema.model.ts`: mirrors `MetadataSchemaSummary`'s wire shape verbatim
          (snake_case, no renaming — the server has no `rename_all`).
    - [x] `schemas/schema.service.ts`: `list()`, `get(id)`, `getShaclDocument(id)` (negotiated
          Turtle fetch).
    - [x] `schemas/schema-list`: table of registered schemas (label, version, target classes,
          created date), links into detail.
    - [x] `schemas/schema-detail`: JSON summary + raw SHACL shape, read-only.
    - [x] Routes `/schemas` and `/schemas/:id`, both behind `authGuard`; `/` redirects to
          `/schemas`.
    - [x] `e2e/schemas.spec.ts`: list → detail navigation, the "view resources" link, and an
          unknown-id error banner (a live-browser regression test for the content-negotiation bug
          fixed in `rdf_negotiation`).

    **Status:** Done

??? success "M2. Resources list + view within a schema"
    Still read-only. `GET /metadata-schemas/{id}/resources` (list) and `GET /resources/{id}`
    (summary + negotiated RDF, same pattern as milestone 1). Surface `owner_subject` and
    `created_at` in the list; reuse the schema-detail page's raw-Turtle view for the resource body.

    - [x] `resources/resource.model.ts` + `resource.service.ts`.
    - [x] `resources/resource-list` at its own route, `/schemas/:schemaId/resources` — linked from
          schema-detail ("View resources for this schema").
    - [x] `resources/resource-detail` at `/schemas/:schemaId/resources/:id`.
    - [x] `e2e/resources.spec.ts`: submit-then-list-then-view (fixture data created directly via
          the API in `e2e/support/api-client.ts`, since there's no create-schema/submit-resource UI
          yet to arrange it through) and an unknown-id error banner.

    **Status:** Done

??? success "M3. Resource submission + edit (raw Turtle textarea)"
    First write path. Deliberately _not_ a generated form yet — a plain Turtle textarea plus a
    "Submit"/"Save changes" button against `POST /metadata-schemas/{id}/resources` and
    `PUT /resources/{id}`. Both endpoints run the body through `ShaclValidator` server-side and
    return `422` with a `ValidationReport` (`{ conforms, violations: [{ focus_node, result_path,
    message }] }`) on failure — that report renders inline, per-violation, not as a single opaque
    error banner.

    - [x] `resources/resource-editor`: shared between create and edit — an absent (optional, not
          `.required()`) `id` input means create, present means edit; `withComponentInputBinding`
          just doesn't set it at all on the `create` route rather than needing two components.
          `linkedSignal` prefills the textarea from the loaded resource in edit mode once, while
          staying writable for the user's own edits afterwards.
    - [x] `resources/validation-report.model.ts` (+ an `isValidationReport` type guard, since a
          `422` isn't necessarily a validation report — narrowing rather than assuming) and
          per-violation rendering against the textarea.
    - [x] Edit gated client-side on `me().sub === resource.owner_subject || 'admin' in me().roles`
          (the server enforces this too via `authorize_edit` — the client check is UX, not
          security; the role name constant lives next to this one check, per AGENTS.md's
          "Authorization is generic RBAC" note).
    - [x] Routes `/schemas/:schemaId/resources/create` and `/schemas/:schemaId/resources/:id/edit`
          — registered _before_ the existing `.../resources/:id` detail route, since Angular
          matches route order and `:id` would otherwise swallow the literal `create` segment too.
    - [x] `e2e/resource-editor.spec.ts`: submit → view, a non-conforming submission's validation
          report rendering inline without navigating, and a full submit → edit → re-view round trip
          — entirely through the browser's own session, not the API-fixture helper, so ownership is
          genuinely exercised end to end rather than incidentally true.

    **Status:** Done

??? success "M4. Schema creation (raw Turtle textarea)"
    Same raw-Turtle-textarea approach as milestone 3, this time for `shacl_document`, plus `label`,
    `abstract_schema`, and `extend_schema_ids` (a multi-select over the existing schema list from
    milestone 1 — only currently-released schemas are valid extend targets server-side anyway, so
    that list is exactly right). `POST /metadata-schemas`.

    - [x] `schemas/schema-editor` (create only for now — draft _editing_ is milestone 6). Creating a
          schema only opens its initial **draft** — no `metadata_schema_versions` row exists yet, so
          `schema-list`/`schema-detail` (which only ever show a schema's _latest released version_)
          won't show it until a later release step. There's no client-facing draft view until
          milestone 6, so the editor shows an inline success message with the new id instead of
          navigating anywhere.
    - [x] `core/api-error.model.ts` (+ `isApiErrorBody` type guard): schema creation has no
          `ValidationReport` path like resource submission does — a `400` here is `AppError`'s plain
          `{ "error": "<message>" }` shape (invalid SHACL/Turtle syntax, or a bad
          `extend_schema_ids` reference), specific enough to surface directly rather than behind a
          generic fallback.
    - [x] Route `/schemas/create`, registered before `/schemas/:id` (same param-ordering reason as
          the resources routes), linked from `schema-list`.
    - [x] `e2e/schema-editor.spec.ts`: create → inline success message, confirms the new schema
          isn't in the published list yet, and an invalid-SHACL submission's error banner rendering
          inline without navigating.

    **Status:** Done

??? success "M5. SPARQL search"
    Built ahead of milestones 3/4 (deferred above) at explicit request. `GET /search/sparql` — a
    single query textarea and a results view, much simpler than the reference client's
    segmented/fixed-prefix SPARQL editor since no saved-query concept exists server-side to
    preserve. No "plain-textarea component" to share with 3/4 after all, since those don't exist
    yet — `search-page` owns its own textarea directly.

    - [x] `core/sparql-media-type.ts`: the `Accept: application/sparql-results+json` constant —
          **always sent explicitly**, never left to a browser's default `Accept` header. Along the
          way, found and fixed the exact same content-negotiation bug this session already hit once
          in `rdf_negotiation` (see
          `apps/fair-data-point-server/src/sparql.rs`'s own doc comment): its
          `accepted_media_types` had zero filtering, and `sparesults::QueryResultsFormat::from_media_type`
          treats bare `text/plain` — part of Chrome's default `Accept` header — as a legacy alias
          for CSV. Fixed with the same allowlist approach, sharing `rdf_negotiation::RDF_MEDIA_TYPES`
          (now `pub`) for the RDF-graph half of its own allowlist rather than duplicating it.
    - [x] `search/sparql-result.model.ts`: interprets a response as SELECT bindings, an ASK
          boolean, or — if it isn't JSON at all — falls back to displaying it as raw text (a
          CONSTRUCT/DESCRIBE query's RDF graph response, not a results-JSON body). Pure function,
          unit-tested directly with no HTTP mocking needed.
    - [x] `search/search.service.ts` + `search/search-page`: a signal-driven `rxResource` keyed on
          a fresh object per submit (not the query string itself) so re-running an unchanged query
          still retriggers a request.
    - [x] Route `/search`, guarded, linked from the header nav.
    - [x] Verified live via Playwright against the real server for all three result shapes (SELECT,
          ASK, CONSTRUCT) — not just the unit tests, given how the last content-negotiation bug
          only surfaced in a real browser.
    - [x] `e2e/search.spec.ts`: all three result shapes plus the empty-results case, checked into
          the suite (not just manually driven) — see AGENTS.md's "E2E coverage ships with the
          feature" note for why this is standard from here on, not an opt-in extra.

    **Status:** Done

??? success "M6. Draft/version lifecycle (admin)"
    The schema authoring workflow beyond initial creation: `GET/PUT/DELETE
    /metadata-schemas/{id}/draft`, `GET .../draft/compatibility`, `GET/POST .../versions`,
    `GET .../versions/{version}`. Nothing else depends on this, so it's fine this late. No role or
    ownership gate exists on any of these six endpoints server-side (unlike `resources::
    authorize_edit`), so none is invented client-side either — open to any authenticated user, same
    as schema creation (milestone 4).

    - [x] `schemas/schema-draft-editor`: one page for both "no draft yet" (a create form) and "an
          open draft exists" (that same form, prefilled, plus Save/Delete) — which of those two is
          shown is determined by whether `SchemaService.getDraft` resolves to `null` or a value, not
          a route param (there's no `id` to be absent/present here, unlike `ResourceEditor`). A `404`
          from that endpoint is treated as a normal, expected "nothing open yet" outcome, not an
          error state.
    - [x] `schemas/schema-versions` (list + release-new-version flow, compatibility check surfaced
          before allowing a release — the report loads automatically and renders above the release
          form whenever a draft is open; the release button is disabled only while that check is
          still loading, not based on its outcome, since the server itself never blocks a release on
          compatibility either).
    - [x] `schema-editor` (milestone 4) now navigates to `/schemas/:id/draft` on success instead of
          showing an inline "created, but not released" message — the workaround its own doc comment
          said was only there because milestone 6 didn't exist yet.
    - [x] `e2e/schema-draft-editor.spec.ts` + `e2e/schema-versions.spec.ts`, plus updated assertions
          in `e2e/schema-editor.spec.ts` for the new navigation.

    **Status:** Done

??? success "M7. Replace raw-Turtle textareas with generated SHACL forms"
    Built once the raw-Turtle authoring loop (milestone 3) had proven the validation round-trip
    works end-to-end. Ports the reference Vue client's `SHACLFormParser` idea, but as a _hybrid_
    widget-derivation policy modeled on `Health-RI/fairdata-form`'s `derive_widget` instead of that
    client's strict `dash:editor`-required approach (which silently drops any property without one
    — and this repo's schemas don't carry that annotation yet, so porting it as-is would render
    every existing schema's form empty today): a `dash:editor` hint is honored when present, else a
    fallback chain reads the plain SHACL constraints (`sh:in` → select, `xsd:boolean` → boolean,
    `xsd:date`/`xsd:dateTime` → date, `sh:nodeKind sh:IRI` alone → uri, else text) so a form field
    never just vanishes.

    - [x] `packages/shacl-form` (`@health-ri/shacl-form`): a new, framework-agnostic Nx package —
          not a folder inside this app — since this logic has no Angular dependency and is the
          first shared TS/JS library in the workspace. `parsePropertyShapes` (SHACL Turtle → flat
          `PropertyShape[]`, via `n3`), `deriveWidget`/`isMultiple` (the widget-selection policy
          above), and `valuesFromRdf`/`valuesToRdf` (existing-resource prefill and form-values →
          Turtle serialization).
    - [x] `resources/property-field`: one generic `PropertyField` component — not one per widget
          key — `@switch`-ing on `deriveWidget` to render the right native input, with a plain
          add/remove repeater for multi-valued properties.
    - [x] `resources/resource-editor` now fetches the owning schema's _effective_ (fully composed,
          inherited-properties-included) SHACL and renders a `PropertyField` per parsed shape in
          place of the milestone-3 textarea, with a same-page "Edit raw Turtle instead" escape hatch
          (pre-filled from the generated document) for whatever a real schema does that this parser
          doesn't yet handle. New server endpoint, `GET /metadata-schemas/{id}/effective-shacl`,
          backs this — the existing `GET /metadata-schemas/{id}` Turtle representation deliberately
          stays scoped to a schema's _own_ declared shape (what `schema-detail` shows), not what it
          inherits via `extend_schema_ids`, so a separate endpoint was needed for the form to see
          the same merged shapes a submission is actually validated against.
    - [x] Deliberately deferred (not silently dropped — called out in `@health-ri/shacl-form`'s
          README and still represented in `PropertyShape`'s raw fields for a later milestone to pick
          up): `sh:node`/`sh:class` nested sub-form fields, `sh:group` section grouping, `sh:and`
          composition, per-language literal tagging. None of these appear in any schema this repo
          has today.
    - [x] `e2e/resource-editor.spec.ts` rewritten for the generated-form flow (fill by field label
          instead of one big textarea fill), plus new cases for the `sh:in`/boolean/date widget
          fallback chain, the raw-Turtle escape hatch, and — the regression this milestone's own
          manual verification pass caught — a schema composed via `extend_schema_ids`, proving an
          inherited required field (e.g. a base shape's `dct:title`) actually appears in the form
          instead of only surfacing as an opaque validation failure on submit.

    **Status:** Done

??? success "M8. Client-side dry-run validation + native IRI-format checking"
    Both items came directly out of using the generated form live once milestone 7 landed: typing a
    plain string (not a real IRI) into a `uri` widget silently produced malformed Turtle, surfaced
    only as an opaque `400` once the server failed to parse it — and there was no way to check
    whether a resource conforms _before_ actually submitting it.

    - [x] `POST /metadata-schemas/{schema_id}/resources/validate` (server): the exact same
          `ShaclValidator` check `submit`/`update` run, with no side effect either way — nothing is
          persisted or indexed regardless of the result. Always `200 OK` with a `ValidationReport`
          body (never `422`), since a non-conforming result isn't this request _failing_, it's the
          check succeeding at reporting that. `resources.rs`'s three validation call sites (`submit`,
          `update`, this) now share one `build_validator` helper instead of each re-deriving the
          effective shapes.
    - [x] `resource-editor` gains a "Check" button next to "Submit"/"Save changes" — calls the new
          endpoint and renders the same violations list a failed real submission would (or a plain
          "This resource conforms to the schema." message), without navigating or persisting
          anything.
    - [x] The generated form's fields now sit inside a real `<form>`, and `submit`/`checkValidity`
          call its `reportValidity()` before doing anything else — this is what actually turns the
          `uri` widget's pre-existing (but previously unchecked) `type="url"` into a real guard: a
          non-URL value like `"Health-RI"` is now caught by the browser's own accessible native
          validation UI, before any request is made, instead of round-tripping to the server first.
          A typeahead/autocomplete against known vocabularies (e.g. SPDX license IRIs) would be a
          fuller version of this same idea — not attempted here, deliberately narrower in scope.
    - [x] `e2e/resource-editor.spec.ts`: the native-validation block-then-fix flow, and "Check"
          reporting both a conforming and a non-conforming result without navigating or persisting.

    **Status:** Done

## Backlog

Roughly in order of impact vs. effort.

??? success "B1. Search and filter across resources and schemas"
    `resource-list` got a server-side search box: `GET /metadata-schemas/{id}/resources?q=...`
    runs a SPARQL query scoped by named graph and maps matches back to resource ids via the graph
    IRI, since a resource's RDF subject isn't reliably tied to its Postgres id. `schema-list` got a
    client-side filter over the already-loaded list. (Both have since moved to server-side paging;
    see AGENTS.md's "Lists are paged on the server, always".)

    **Status:** Done

??? success "B2. Draft resources"
    Resources have a draft/publish state like schemas' draft → compatibility check → release
    lifecycle: a draft stays out of the normal list and search results until it is published, and
    the server validates the stored RDF before creating or publishing it.

    **Status:** Done

??? danger "B3. Export a resource as Turtle, JSON-LD or CSV"
    Not just the raw-Turtle view `resource-detail` renders. `rdf_negotiation`'s content
    negotiation already does this for other endpoints, so this is mostly wiring, not new design.

    **Location:** `apps/fair-data-point-client/src/app/resources/resource-detail`
    **Status:** Planned

??? success "B4. Schema version diff"
    "What changed between 1.0.0 and 1.1.0": a structural diff between SHACL schema versions on the
    server, and a page to compare any two released versions of a schema family.

    **Location:** `apps/fair-data-point-client/src/app/schemas/schema-version-compare`
    **Status:** Done

??? note "B5. Audit trail"
    Who edited what, when. Schemas now record who created them and who released each version
    (`created_by`, `released_by`), but there is no general audit trail; it needs its own design
    pass, not a table bolted onto an existing one. Mind retention: this is personal data.

    **Status:** Needs design

??? note "B6. Comments and annotations"
    On a resource, schema or version. No natural owner among those three yet, so this needs a
    scoping decision before implementation.

    **Status:** Decision needed

??? danger "B7. API keys for programmatic access"
    Keycloak covers interactive auth; this is a second auth mode alongside it, a bigger lift than
    it looks from the client side alone.

    **Status:** Planned

??? note "B8. Surface the federated catalog from this client"
    Changes what this app is (single-FDP browser vs. federated search client): a product decision
    more than a feature.

    **Status:** Decision needed

## Known gaps and out of scope

??? success "G1. Anonymous browsing"
    Every route once needed `authGuard`, because every `/api` route required a Keycloak token. The
    server now has an open router: published records, schemas and its own description are readable
    by anyone, and draft records only by their editors.

    **Status:** Done

??? note "G2. FDP Index mode"
    The reference client's second personality (index entries, ping, deny lists) has no server-side
    counterpart in `fair-data-point-server` and isn't planned.

    **Status:** Out of scope

??? note "G3. Users, memberships and API-keys UI"
    Identity and roles are Keycloak's job in this stack, not the app's; see `crates/keycloak-auth`
    and `auth-core::Principal`. The reference client's Login/Users/UserDetail/ApiKeys screens have
    no equivalent here by design.

    **Status:** Out of scope
