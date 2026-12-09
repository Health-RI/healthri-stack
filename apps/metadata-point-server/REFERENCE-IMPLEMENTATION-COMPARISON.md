# Reference FAIR Data Point vs. `metadata-point-server`

## Scope and method

"The reference FAIR Data Point" here means the system `Health-RI/FAIRDataPoint-client` (a fork of
`FAIRDataTeam/FAIRDataPoint-client`) talks to — a Vue 3 client for the Java
[FAIRDataTeam/FAIRDataPoint](https://github.com/FAIRDataTeam/FAIRDataPoint) reference server.
That Java server was never read directly; its API surface below is reconstructed entirely from
what the Vue client actually calls (`src/api/*/index.ts` in that repo), which is a reliable
proxy for the real contract since the client has no endpoints it doesn't use. Endpoint paths
below are all relative to that server's own base URL, with no `/api` prefix — the reference
implementation doesn't nest its API under one, unlike ours.

`metadata-point-server` was **not built as a port of that API**. It's a from-scratch design
built directly against what a Metadata Point conceptually needs, sharing conventions and code
(`crates/shacl-validation`, `crates/triple-store`, `crates/dcat`) with `federated-catalog-server` instead
of with the reference implementation. The comparison below exists to make deliberate,
informed decisions about what (if anything) from the reference model is worth adopting next —
not as a target to converge on for its own sake.

## The core architectural difference

The reference FAIR Data Point is a **generic, runtime-configured entity tree**: a bootstrap config
(`GET /configs/bootstrap`) hands the client a list of `resourceDefinitions` — each with a
`urlPrefix`, `targetClassUris`, `children`, and `externalLinks` — and the client builds all of
its routing, navigation, and CRUD forms from that at runtime. A repository root can have
catalogs, which have datasets, which have distributions, arbitrarily nested and admin-defined,
each entity type governed by its own SHACL shape (`GET /{entity}/spec`) with `dash:editor`/
`dash:viewer` annotations driving generated forms. Every entity in that tree shares one CRUD
contract (`src/api/builder.ts`'s `build(urlPrefix)`): get/create/update/delete, a draft↔published
state machine (`PUT /{entity}/{id}/meta/state`), paginated children, and per-entity membership
management.

`metadata-point-server` is **flat and narrower on purpose**: two concepts, not an arbitrary
tree. A **metadata schema registry** (`metadata_schemas` + `metadata_schema_versions` +
`metadata_schema_drafts`) and **resources** validated against a schema version
(`resources`, one Postgres table, no nesting). There is no generic entity concept, no
admin-configurable resource-definition tree, and no bootstrap config the client reads to
construct itself — `apps/metadata-point-client` is a small, hand-written Angular app that
knows about exactly these two concepts, not a generic renderer.

## Endpoint-by-endpoint comparison

| Concern                                      | Reference FAIR Data Point (via Vue)                                                                                                                                  | `metadata-point-server`                                                                                                                       | Notes                                                                                                                                                                                                                                                                                                |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bootstrap / self-configuration               | `GET /configs/bootstrap` → `resourceDefinitions[]`                                                                                                                   | _none_                                                                                                                                        | The client has no runtime self-configuration step; its routes/entities are hardcoded.                                                                                                                                                                                                                |
| Generic entity CRUD                          | `GET/{entity}/{id}`, `GET /{entity}/spec`, `POST /{entity}`, `PUT /{entity}/{id}`, `DELETE /{entity}/{id}`, `GET /{entity}/{id}/page/{child}` (`src/api/builder.ts`) | _none_                                                                                                                                        | No generic entity concept at all — see "core architectural difference" above.                                                                                                                                                                                                                        |
| Repository root                              | `GET /`, `GET /spec`, `PUT /`, `DELETE /`, `GET /meta`, `GET /dashboard`                                                                                             | _none_                                                                                                                                        | No single "repository" resource; the schema registry has no analogous root.                                                                                                                                                                                                                          |
| Resource definitions (admin)                 | `GET/POST /resource-definitions`, `GET/PUT/DELETE /resource-definitions/{id}`                                                                                        | _none_                                                                                                                                        | This is the admin UI for defining the entity tree above; nothing to define here since there's no tree.                                                                                                                                                                                               |
| Entity draft/publish state                   | `PUT /{entity}/{id}/meta/state`, `GET /{entity}/{id}/meta`                                                                                                           | _none_                                                                                                                                        | No draft/published distinction for _resources_ — only schemas have a draft/version lifecycle (see below).                                                                                                                                                                                            |
| Membership per entity                        | `GET/PUT/DELETE /{entity}/{id}/members[/{userUuid}]`                                                                                                                 | _none_                                                                                                                                        | Authorization is Keycloak realm roles (`admin`) plus resource ownership (`resources.owner_subject`), not a per-entity membership list.                                                                                                                                                               |
| Metadata schemas: list/read                  | `GET /metadata-schemas?drafts=&abstract=`, `GET /metadata-schemas/{uuid}`                                                                                            | `GET /api/metadata-schemas`, `GET /api/metadata-schemas/{id}`                                                                                 | Ours always returns the _latest published version_; the reference's query params filter drafts/abstract schemas in one call.                                                                                                                                                                         |
| Metadata schemas: draft lifecycle            | `GET/PUT /metadata-schemas/{uuid}/draft` (edit in place, one open draft implied)                                                                                     | `GET/POST/PUT/DELETE /api/metadata-schemas/{id}/draft`                                                                                        | Same "one open draft" shape (`metadata_schema_drafts.schema_id` is a bare PK), but ours also exposes `POST`/`DELETE` explicitly.                                                                                                                                                                     |
| Metadata schemas: draft compatibility check  | _none_                                                                                                                                                               | `GET /api/metadata-schemas/{id}/draft/compatibility`                                                                                          | **We have this, reference doesn't.** Validates the open draft's merged SHACL against every resource already stored under the schema's current released version, before letting an admin release — see `schema_drafts::compatibility`.                                                                |
| Metadata schemas: versioning                 | `POST /metadata-schemas/{uuid}/versions` (release)                                                                                                                   | `GET/POST /api/metadata-schemas/{id}/versions`, `GET /api/metadata-schemas/{id}/versions/{version}`                                           | Both release a draft as an immutable version; ours also lists/fetches individual past versions by number.                                                                                                                                                                                            |
| Metadata schemas: composition                | _none_                                                                                                                                                               | `extend_schema_ids` (frozen to `resolved_extend_version_ids` at release time)                                                                 | **We have this, reference doesn't.** No schema-extends-schema concept in the reference at all — the closest analog, `resourceDefinitions[].children`, is about _nesting entities_, not _composing shape documents_.                                                                                  |
| Metadata schemas: import from another server | `GET /metadata-schemas/import?from=`, `POST /metadata-schemas/import`, `GET /metadata-schemas/updates`                                                               | _none_                                                                                                                                        | No cross-instance schema import/update-check.                                                                                                                                                                                                                                                        |
| Metadata schemas: multi-schema preview       | `POST /metadata-schemas/preview`                                                                                                                                     | `POST /api/metadata-schemas/preview`                                                                                                          | Same idea (merge several schemas' SHACL ad hoc, no draft needed) — `schema_composition::merge_versions` mirrors this directly.                                                                                                                                                                       |
| Resources: create/list/read/update           | `POST /{entity}`, `GET /{entity}/{id}/page/{child}`, `GET /{entity}/{id}`, `PUT /{entity}/{id}` (generic, per entity type)                                           | `POST /api/metadata-schemas/{id}/resources`, `GET /api/metadata-schemas/{id}/resources`, `GET /api/resources/{id}`, `PUT /api/resources/{id}` | Same shape, narrower: resources are always validated Turtle against one schema, not an arbitrary typed entity in a tree. Ours returns a structured `ValidationReport` (`{conforms, violations[]}`) on a `422`; the reference has no equivalent structured-violations contract exposed to the client. |
| RDF vs. JSON content negotiation             | Every entity/schema GET: `Accept: text/turtle` for RDF, else a JSON summary DTO                                                                                      | Same pattern, shared helper (`rdf_negotiation::negotiate`)                                                                                    | Ours negotiates a wider format set per request (Turtle, N-Triples, N-Quads, TriG, RDF/XML, JSON-LD, N3, via `shacl_validation::negotiate_rdf`); the reference client only ever requests `text/turtle` or JSON, though its server may support more.                                                   |
| Search: simple                               | `POST /search {query}` (client-generated SPARQL `FILTER CONTAINS`)                                                                                                   | _none_                                                                                                                                        | No simple/faceted search endpoint.                                                                                                                                                                                                                                                                   |
| Search: SPARQL                               | `GET/POST /search/query` (client-composed query, fixed prefixes/template)                                                                                            | `GET/POST /api/search/sparql`                                                                                                                 | **Ours is the more standards-compliant one**: real SPARQL 1.1 Protocol (`query` param, form-encoded, or raw `application/sparql-query` body) against the actual triple store, not a client-assembled query string sent to a bespoke endpoint.                                                        |
| Search: filters                              | `GET /search/filters`                                                                                                                                                | _none_                                                                                                                                        | No pre-computed facet list.                                                                                                                                                                                                                                                                          |
| Search: saved queries                        | `GET/POST /search/query/saved`, `DELETE /search/query/saved/{uuid}`                                                                                                  | _none_                                                                                                                                        | No saved-query persistence or visibility levels (private/internal/public).                                                                                                                                                                                                                           |
| Users / auth                                 | `POST /tokens {email,password}`, `GET/POST/PUT/DELETE /users*`, `GET /memberships`, `GET /profile/{id}`                                                              | `GET /api/me` (reads the validated Keycloak principal)                                                                                        | **Identity is Keycloak's job here, not this server's** — see "Auth model" below. No user CRUD, no email/password, no profile pages.                                                                                                                                                                  |
| API keys                                     | `GET/POST/DELETE /api-keys`                                                                                                                                          | _none_                                                                                                                                        | No API-key concept; only Keycloak-issued bearer tokens.                                                                                                                                                                                                                                              |
| Settings                                     | `GET/PUT /settings`                                                                                                                                                  | _none_                                                                                                                                        | No app-level settings resource (branding, metrics, autocomplete sources, etc.).                                                                                                                                                                                                                      |
| Reset to defaults                            | `POST /reset`                                                                                                                                                        | _none_                                                                                                                                        | No destructive reset-to-seed-state admin action.                                                                                                                                                                                                                                                     |
| Forms autocomplete                           | `POST /forms/autocomplete`                                                                                                                                           | _none_                                                                                                                                        | No server-backed autocomplete for SHACL `dash:AutoCompleteEditor` fields.                                                                                                                                                                                                                            |
| Label resolution                             | `GET /label?iri=`                                                                                                                                                    | _none_                                                                                                                                        | No generic "resolve this IRI to a human label" endpoint.                                                                                                                                                                                                                                             |
| Actuator/info                                | `GET /actuator/info`                                                                                                                                                 | `GET /health`                                                                                                                                 | Ours is a liveness check only; the reference's is a Spring Boot actuator endpoint (build/version info), different purpose.                                                                                                                                                                           |
| FAIR Data Point Index mode                   | `GET/PUT/DELETE /index/*`, `POST /index/admin/trigger`                                                                                                               | _none_                                                                                                                                        | The reference client's whole second personality (a registry-of-FDPs crawler/index) has no counterpart — and isn't the closest analog to what `federated-catalog-server` does either; `federated-catalog-server` _federates queries live_, it doesn't crawl/cache entries.                            |

## What we have that the reference doesn't

- **Draft → version → release lifecycle with a compatibility gate.** `metadata_schema_drafts`
  is a genuinely separate, mutable-in-place staging area from the immutable
  `metadata_schema_versions` history, and `GET /api/metadata-schemas/{id}/draft/compatibility`
  checks a draft against real stored data before release — the reference's single mutable
  schema document has no equivalent safety check.
- **Schema composition (`extend_schema_ids`).** Resolved and frozen at release time
  (`resolved_extend_version_ids`), so an extended schema's dependency never silently drifts —
  matching this workspace's general pinning philosophy. No analog in the reference.
- **Structured SHACL violation reports on write.** A failed `POST`/`PUT` on a resource returns
  `{conforms: false, violations: [{focus_node, result_path, message}]}` (`422`), not just a
  generic error.
- **Real SPARQL 1.1 Protocol compliance** on `/search/sparql`, against `crates/triple-store`
  directly, instead of a bespoke client-composed-query endpoint.

## What the reference has that we deliberately don't (yet, or at all)

- The entire **generic entity tree** (resource definitions, arbitrary nesting, per-entity
  membership, draft/publish state on resources themselves) — the biggest structural gap, and
  not planned to be closed; see `apps/metadata-point-client/TODO.md` for why the client was
  built against our narrower model instead of this one.
- **Users, memberships, API keys, settings, reset-to-defaults** — identity and authorization
  are Keycloak's job in this stack (`crates/keycloak-auth`, `auth_core::Principal`), so these
  have no equivalent here by design, not by omission.
- **Search filters, saved queries, schema import/update-check, forms autocomplete, label
  resolution, FAIR Data Point Index mode** — all real gaps, none currently planned; would each need their
  own design rather than a direct port, given how differently this server's data model shapes
  the equivalent problem (e.g. "saved queries" would need a visibility model that doesn't
  presuppose email/password accounts).

## Data model and storage

Reference: a single Java/Spring server's own persistence (unread directly here), with the
client's `EntityConfig`/SHACL-view/form layer doing all the RDF-vs-JSON translation
client-side.

Ours: Postgres is the source of truth (`metadata_schemas`, `metadata_schema_versions`,
`metadata_schema_drafts`, `resources`) and `crates/triple-store` (RocksDB-backed `oxigraph`) is
a **derived, rebuildable index** — every graph it holds is loaded from a document already
durably stored in Postgres, named after that row's id (`rdf_index::{metadata_schema,resource}_graph_iri`).
`rdf_index::reindex_all` rebuilds it from Postgres on boot whenever the store is empty, so it's
never itself a source of truth. This split has no direct analog in what's known of the
reference server's design.

## Auth model

Reference: `POST /tokens {email, password}` issues the client's own JWT, persisted in
`localStorage`; authorization is `user.role === 'ADMIN'` plus per-entity
`member.membership.permissions[].code`.

Ours: Keycloak-issued, audience-scoped OIDC tokens (`crates/keycloak-auth` validates them via
JWKS), carrying realm roles (`admin`) and a stable `sub` used as `resources.owner_subject` for
ownership-based authorization (`resources::authorize_edit`: owner or admin). No login endpoint
of our own, no stored credentials, no per-entity membership list — see AGENTS.md's "Auth flow"
notes.

## Sources

- `Health-RI/FAIRDataPoint-client` (fork of `FAIRDataTeam/FAIRDataPoint-client`), specifically
  every module under `src/api/` — read directly, not summarized from documentation.
- `apps/metadata-point-server/src/*.rs` (`main.rs`'s route table is the authoritative list of
  what this server actually exposes) and `crates/{shacl-validation,triple-store,dcat}`.
