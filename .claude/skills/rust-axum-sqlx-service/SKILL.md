---
name: rust-axum-sqlx-service
description: Conventions for the Rust backend services in this repo (axum + sqlx + Postgres, Keycloak-validated auth). Use when adding, scaffolding, or modifying a service under apps/*-server or the shared crates/keycloak-auth library.
---

# Rust backend services in this monorepo

Each full-stack product pairs `apps/<name>-server` (this skill) with `apps/<name>-client`
(Angular — see the `angular-keycloak-app` skill). All Rust crates live in one Cargo workspace
rooted at the repo root (`Cargo.toml`), wired into Nx via hand-written `project.json` files
using the `nx:run-commands` executor — there is no official Nx plugin for Cargo, so `nx build`,
`nx test`, `nx lint`, etc. on a Rust project are thin wrappers around `cargo <cmd> -p <crate>`.

## Scaffolding a new server

```
cargo new --bin apps/<name>-server --name <name>-server
```

Then:

1. Add it to the root `Cargo.toml`'s `[workspace] members`.
2. Copy `apps/fair-data-point-server/project.json`, replacing the crate name and picking an
   unused `PORT` (8081–8085 are taken) — this gives you `build`/`serve`/`test`/`lint`/
   `format-check` Nx targets for free.
3. Copy `.env.example`, `migrations/0001_init.sql`, and the `main.rs` skeleton from an existing
   server, updating the example `DATABASE_URL` (database name/user) and `PORT` values in
   `.env.example` only — `main.rs` itself must not hardcode a fallback for any of these; it
   reads them with `env::var("X").context("X must be set")?` and fails fast on startup if
   they're missing (see CLAUDE.md's Engineering philosophy: no hardcoded strings or default
   values in application code, ever).
4. Add a matching database + user to `tools/docker/postgres-init/01-create-databases.sql` and a
   client entry to `tools/docker/keycloak/healthri-realm.json` (see the `angular-keycloak-app`
   skill for the realm-file details).
5. Add `implicitDependencies: ["keycloak-auth"]` to the new `project.json` so `nx affected`
   correctly reruns it when the shared auth crate changes.
6. Add `publish = false` to the new crate's `[package]` table (it's an internal app, not meant
   for crates.io) and `[lints] workspace = true` so it inherits the workspace's strict
   `forbid(unsafe_code)` / `deny(clippy::all)` lint levels — every crate in this workspace opts
   in explicitly rather than relying on it being implicit.

## Dependency version gotchas already resolved here

These bit us once; don't reintroduce them by copying stale examples from the internet:

- **sqlx**: the `postgres`/`runtime-tokio-rustls` feature names from older sqlx docs no longer
  exist. Use `features = ["postgres", "runtime-tokio", "tls-rustls", "macros", "migrate", "uuid", "chrono"]`.
- **jsonwebtoken** (v11): has no default crypto backend. Without a backend feature enabled, any
  decode call panics at runtime with "Could not automatically determine the process-level
  CryptoProvider" — it will _build_ fine and only fail when a request actually hits the auth
  middleware. Two backends are available: `rust_crypto` and `aws_lc_rs`. **Use `aws_lc_rs`** —
  `rust_crypto`'s RSA implementation pulls in the `rsa` crate, which has an unpatched timing
  side-channel (`RUSTSEC-2023-0071`, caught by `cargo deny check`) with no safe upgrade
  available. `aws_lc_rs` needs `cmake` and a C compiler on the build machine (`brew install
cmake` on macOS); that's a one-time environment cost, not a per-build one.
- **reqwest**: the feature is `rustls`, not `rustls-tls`.
- When adding any new crate, prefer `cargo add <crate> --features <f1>,<f2>` over hand-editing
  `Cargo.toml` — it validates feature names against the real published metadata instead of
  whatever an LLM or blog post remembers, and resolves real current version numbers (`cargo
add` always adds the latest major, so this also satisfies the "stay on current majors" rule
  in CLAUDE.md's Engineering philosophy for free). Then pin it exact (`cargo add` writes a caret
  range by default — change it to `=x.y.z` by hand to match every other dependency in this
  repo) and run `cargo deny check` before committing; it checks RustSec advisories and the
  license allowlist in `deny.toml` and would have caught the `rsa`/`rust_crypto` issue above
  immediately. Periodically re-check existing pins too — `cargo info <crate>` prints the latest
  published version, so a quick loop over every dependency name is enough to spot drift (there's
  no built-in `cargo outdated`-for-majors command).

## Auth model

Keycloak JWT validation lives in the shared `crates/keycloak-auth` library, not duplicated per
service:

- `KeycloakAuth::new(KeycloakConfig { issuer_url, audience, jwks_cache_ttl })` builds a
  validator that fetches and caches the realm's JWKS from
  `<issuer_url>/protocol/openid-connect/certs`.
- Mount `keycloak_auth::auth_middleware` via `middleware::from_fn_with_state` on whichever
  `Router` you want protected — see `apps/fair-data-point-server/src/main.rs` for the pattern
  of a public `/health` route plus an `/api` sub-router behind auth (the route _topology_ itself
  lives in `src/lib.rs`'s `protected_router()`/`health_router()` — see "Sharing DTOs with the
  Angular client" below for why).
- Handlers pull the authenticated user via the `Claims` extractor
  (`async fn handler(claims: Claims) -> ...`), not by reaching into request extensions manually.
- `issuer_url` must match the token's `iss` claim byte-for-byte (including scheme and port);
  when testing against the local docker-compose Keycloak this is
  `http://localhost:8080/realms/healthri`.
- Audience validation is opt-in (`KeycloakConfig.audience: Option<String>`). If you set it,
  the corresponding Keycloak client needs an `oidc-audience-mapper` protocol mapper including
  its own client ID in the token's `aud` claim — Keycloak does not do this by default.

## Sharing DTOs with the Angular client (OpenAPI)

Every JSON request/response struct is the single source of truth for its TypeScript mirror on
the paired client — see the `angular-keycloak-app` skill's matching section for the client half.
This is wired via `utoipa` + `utoipa-axum` (deriving an `OpenAPI` document straight from the
existing handlers/structs) and `openapi-typescript` (turning that document into a generated
`.ts` file the client imports from). Both `fair-data-point-server` and `federated-catalog-server` already
have this fully wired; a **new** server should copy the same shape from day one rather than
retrofit it later:

- **`src/lib.rs` + thin `src/main.rs` + `src/bin/export_openapi.rs`.** The route topology
  (`health_router()`, `protected_router()`, both returning `OpenApiRouter<AppState>`) lives in
  `lib.rs` so a second binary can build the identical `OpenApi` document via
  `.split_for_parts()` _without ever needing a real `AppState` value_ — `split_for_parts()` only
  needs the `AppState` **type**, not an instance, so the export binary needs no `DATABASE_URL`,
  no Keycloak config, nothing. `main.rs` stays thin: load env, build the real `AppState`, apply
  the Keycloak `route_layer` around `protected_router()` specifically (never around
  `health_router()` — `/health` must stay public), `.with_state(state)`, serve. Give the two
  binaries distinct `[[bin]]` names in `Cargo.toml` (e.g. `<name>-server` and
  `<name>-server-export-openapi`) — otherwise `cargo build --workspace` warns about an output
  filename collision once a second server does the same. **Also add `default-run =
"<name>-server"` to `[package]`** — without it, a crate with more than one `[[bin]]` makes
  bare `cargo run -p <name>-server` (no `--bin` flag) ambiguous and it refuses to run at all,
  which breaks the existing `serve` Nx target (`cargo run -p <name>-server`) outright. This is
  easy to miss because `cargo build`/`cargo test`/`cargo clippy` all still succeed — only `cargo
run` (and therefore `nx serve`) breaks, so build/lint/test passing is not enough to catch it;
  actually running the server is what caught this here.
- **Every JSON-bearing struct gets `#[derive(utoipa::ToSchema)]`** alongside its existing
  `Serialize`/`Deserialize`, and every handler with a real JSON request/response gets
  `#[utoipa::path(...)]` (switching its registration from plain `.route(...)` to
  `utoipa_axum::routes!(...)` in the router-building function). Endpoints with no JSON contract
  at all — RDF-content-negotiated responses, the SPARQL-protocol endpoints — stay as plain,
  unannotated `.route(...)` calls; OpenAPI has nothing useful to say about an arbitrary
  content-negotiated string body, and the client doesn't need generated types for those either.
  For an endpoint that's content-negotiated between RDF and a JSON summary, document only the
  JSON variant (`content_type = "application/json"` on that one `responses(...)` entry).
- **Always give `#[utoipa::path]` an explicit `operation_id`.** Without one, utoipa defaults to
  the Rust function's own name — and this codebase reuses names like `get_one`/`create`/`list`
  across modules (`metadata_schemas::get_one`, `resources::get_one`, ...), which collide into a
  single, silently-overwritten TypeScript type once `openapi-typescript` generates its
  `operations` interface. Pick a name unique across the _whole_ server, e.g.
  `operation_id = "get_metadata_schema_draft"`.
- **Use named `StatusCode` constants, never a bare integer**, per this repo's "no magic
  numbers" rule (see CLAUDE.md's Engineering philosophy) — `utoipa` parses `status = <path>` by
  matching the path's _last segment name_ against its own internal status-code table, so
  `status = StatusCode::CREATED` (or fully-qualified `axum::http::StatusCode::CREATED` if
  nothing else in the file already imports it — importing it _only_ for this would itself be an
  unused-import error, since the macro consumes the tokens syntactically and never emits a real
  reference to the type) works exactly like `status = 201`, with no change to the emitted spec.
- **Ad hoc `serde_json::json!({...})` bodies need a real named struct first** — `utoipa` can only
  describe a concrete type. `dto.rs` is the place for a response shape shared by more than one
  handler module (e.g. a `CreatedId { id: Uuid }` reused by two different `201 Created` routes);
  anything used by only one module belongs next to that module instead. **Preserve the exact
  wire shape when replacing a `json!()` body** — a fieldless enum (`enum Status { Ok, Degraded
}`) serializes as a bare string (`"ok"`), not an object, so replacing `json!({"status": "ok"})`
  needs a wrapper struct (`struct HealthStatus { status: Status }`) to keep the same
  `{"status": "ok"}` shape. This is a silent behavior change, not a compile error — `cargo
build`/`clippy`/`test` all pass either way, and it was only caught by actually curling the
  running endpoint.
- **New Nx target `generate-openapi`** (`nx:run-commands`, same shape as every other Rust
  target here): `cargo run -p <name>-server --bin <name>-server-export-openapi --
apps/<name>-server/openapi.json`. Keep `"cache": true` on this one (its inputs are the
  server's own source tree) — but see the client-side skill for why the _consuming_ target
  must NOT be cached the same way.
- **`openapi.json` is committed to git**, like `Cargo.lock` — a diff to it is a reviewable part
  of whatever change produced it, not a build artifact to gitignore.

## Derived read-model columns

When a list needs something that lives inside a stored document (a resource's title, types,
description, searchable text), derive it when the document is saved and store it in columns beside
it, rather than parsing every document on every request. `fair-data-point-server`'s
`resource_summary.rs` is the example: pure functions from the document to the columns, written on
create and update, with a one-time startup backfill (`resources::backfill_summaries`, driven by a
`summary_derived` flag) for rows that predate the migration. The document stays the source of
truth; the columns are rebuilt, never edited. Build a filtered list with `sqlx::QueryBuilder` and
`push_bind` (never string-built values), and escape `LIKE` wildcards in user text
(`resource_summary::like_pattern`).

The same goes for filtering on what a document _says about a field_ (the catalogue's field filters,
"facets"): `resource_fields.rs` derives one `resource_field_values` row per distinct (field, value)
when a resource is saved — inside the saving transaction, via `resource_fields::replace` — with a
typed date or number where the value is one, and `resource_facets.rs` turns each filter into an
`EXISTS` condition on that table, so a single query filters, orders, counts and pages. Don't ask the
triple store for matching ids and hand them back to Postgres: that cannot be paged in the database
and does not scale. Rows that predate the table are indexed once at startup
(`resource_fields::backfill`, driven by a `fields_indexed` flag).

## A server with no database

`portal-server` serves static content files and has no Postgres, so none of the database steps above
apply to it: no `sqlx`, no migration, no `DATABASE_URL`, no entry in `postgres-init`. It loads and
validates everything at startup (`store.rs`) and fails to start on any mismatch. Two gotchas:

- `serde` needs its `rc` feature to serialize an `Arc<T>`, which is how the store hands out shared,
  read-only content without cloning it per request.
- A self-referencing type in an `OpenAPI` schema (`Block::TwoColumns` holding `Vec<Block>`) overflows
  the stack when the document is built, in the real server as well as the export binary. Name the type
  (not `Self`) and mark the field `#[schema(no_recursion)]` so utoipa emits a `$ref`.

## Container images

`apps/ncp-sync-server/Dockerfile` is the first service image in this repo. Copy its shape for the
next one rather than starting over:

- **Build from the repository root.** Build with `docker build -f apps/<name>-server/Dockerfile .`,
  because Cargo needs every workspace member's manifest. The build context is filtered by a
  `Dockerfile.dockerignore` next to that Dockerfile, not by a root `.dockerignore`, so each image
  scopes its own context (see AGENTS.md on configuration scoping). It's an allow-list (`*`, then
  `!Cargo.toml`, `!Cargo.lock`, `!rust-toolchain.toml`, `!apps/*-server/`, `!crates/`, `!tools/`)
  that always excludes `**/.env*` and `**/target/`.
- **Build stage:** `rust:<toolchain>-slim-<debian>`, pinned by tag and digest.
  - Set `ENV RUSTUP_TOOLCHAIN=<toolchain>`. Without it, `rust-toolchain.toml` makes rustup
    download clippy and rustfmt.
  - Build with `cargo build --release --locked -p <crate>`.
  - Use BuildKit cache mounts for `/usr/local/cargo/registry` and the target directory, and copy
    the binary out of the cached target directory.
- **Runtime stage:** `gcr.io/distroless/cc-<same debian>:nonroot`, pinned by digest. The matching
  Debian release keeps glibc in step.
  - It has glibc, libgcc and CA certificates and nothing else. Check `ldd` on the release binary
    before assuming it's enough; a crate that links OpenSSL or another system library needs a
    different base.
  - It runs as uid 65532. `ENTRYPOINT` is the binary.
  - No configuration goes into the image: no `ENV` for settings, and no `EXPOSE` tied to a
    port that comes from `PORT`.
- **Nx targets:** three, each one Docker command, chained with `dependsOn`:
  - `docker-build` builds the image as `<name>-server`;
  - `docker-tag` (`"dependsOn": ["docker-build"]`) tags it as
    `${IMAGE_REGISTRY}/<name>-server:${IMAGE_TAG}`;
  - `docker-push` (`"dependsOn": ["docker-tag"]`) pushes that tag.

  `docker-tag` and `docker-push` fail if either variable is unset.

- **Publishing:** `.github/workflows/images.yml` runs `nx affected -t docker-push` on every push
  to `develop`, with the registry `ghcr.io/health-ri` and the commit SHA as tag. A new service
  image only needs a `docker-push` target to be picked up. The image isn't run in CI. Add
  `LABEL org.opencontainers.image.source` pointing at this repository: it links the ghcr.io
  package to the repo, which is how the workflow's `GITHUB_TOKEN` gets write access to it.
  - Pinning digests needs no Docker: ask the registry for the multi-arch index digest, e.g.
    `curl -sI -H 'Accept: application/vnd.oci.image.index.v1+json' https://gcr.io/v2/distroless/cc-debian13/manifests/nonroot`
    (Docker Hub needs a token from `auth.docker.io` first).

## Local dev loop

```
docker compose up -d          # postgres (with per-app DBs/users) + keycloak (realm auto-imported)
cp apps/<name>-server/.env.example apps/<name>-server/.env
pnpm nx serve <name>-server    # or: cargo run -p <name>-server
```

`sqlx::migrate!("./migrations")` runs automatically on startup against `DATABASE_URL` — there
is no separate migrate step in dev. Note: bumping Postgres's _major_ version in
`docker-compose.yml` requires `docker compose down -v` first — its on-disk data format isn't
compatible across majors, and this repo has no production data to migrate, so a clean volume is
the right move locally (a real production upgrade would use `pg_upgrade` instead).

Tests that need a real Postgres read its URL from a per-server variable (`FDP_TEST_DATABASE_URL`,
`NCP_SYNC_TEST_DATABASE_URL`), migrate a schema of their own, drop it afterwards, and are skipped
with a message when the variable is unset, since CI's checks job has no database
(`fair-data-point-server/tests/support/mod.rs`). A server's handlers are tested through its real
router by putting the caller's `Principal` into the request's extensions, where the auth middleware
would.

Get a test token and hit a protected route:

```
TOKEN=$(curl -s -X POST http://localhost:8080/realms/healthri/protocol/openid-connect/token \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=password&client_id=<name>-client&username=testuser&password=testuser" \
  | jq -r .access_token)
curl -H "Authorization: Bearer $TOKEN" http://localhost:<port>/api/me
```

## A public endpoint must be bounded

An endpoint anyone can call without a token (`fair-data-point-server`'s SPARQL endpoint) takes the
cost of a request out of the caller's hands: it runs on a blocking thread (`spawn_blocking`, never
on the async workers), and the work has a time limit and a result-size limit that come from
configuration (`SPARQL_TIMEOUT_SECONDS`, `SPARQL_MAX_RESULTS`; required, no defaults, like every
other setting). `triple_store::QueryLimits` is the example. A query that goes over is stopped
(`503`) or refused (`400`) with a message saying what to change; it is never silently truncated.

A public endpoint never makes the server send a request on a caller's behalf. SPARQL's `SERVICE`
does exactly that (anonymous SSRF to anything the server can reach, its reply echoed back), so
`triple_store::TripleStore::query` refuses it before evaluation (`QueryRefusal`, a `400`) and runs
every query with a service handler that refuses in place of oxigraph's HTTP client. Turning off
oxigraph's `http-client` feature instead does not work: `shacl-validation`'s `rudof_rdf` enables it
and Cargo unifies features across the workspace. A `500` answers with a generic message and keeps
its cause in the log (`AppError::into_response`): a driver's or evaluator's error text is not for
an anonymous caller.

The other public endpoints (`/api/about`, `/api/summary`, for the front page) are cheap by
construction: `about` is deployment configuration (`FDP_TITLE`, `FDP_DESCRIPTION`, `FDP_PUBLISHER`,
required) and `summary` is two `COUNT` queries with a bounded result.

## Three kinds of route: protected, open, public

`fair-data-point-server` splits `/api` into three routers, each wrapped in its own layer in
`main.rs` before they are merged:

- `protected_router`, behind `keycloak_auth::auth_middleware`: no valid token, no answer. Anything
  that changes something, runs a check on input the caller sends (`POST /resources/validate`,
  `POST /metadata-schemas/preview`), shows unreleased work (schema drafts) or is about the caller
  (`/me`).
- `open_router`, behind `keycloak_auth::optional_auth_middleware`: what the FDP publishes, readable
  by anyone. Handlers take `Option<Principal>` (`auth_core` implements `OptionalFromRequestParts`):
  `None` is a caller who sent no token. A token that is sent but invalid is still a 401, never
  served as a visitor. Only published records and released schemas, never a draft (a draft record
  is a 404 to all but whoever may edit it, `resources::may_read`), never a username to a caller
  who is not signed in (`visibility::person_for`: `owner_name`, `created_by`, `released_by`), and
  `mine=true` without a caller is a 400 that says so. Its operations declare
  `security((), ("bearerAuth" = []))` in the `OpenAPI` document.
- `public_router`, with no auth layer at all: the SPARQL endpoint, `about` and `summary`.

Two routers may serve the same path with different methods (`GET /resources/{id}` is open, `PUT`
protected): axum merges them, each keeping its own layer.

## Errors and content negotiation

Every error body is JSON, `{ "error": "..." }`: handlers return `AppError`, and the `json_errors`
layer in `main.rs` rewrites what the framework itself refuses (a query or path that does not parse,
a missing route, a missing token) into the same shape, so a client never has to special-case plain
text. An `Accept` header that asks for nothing an endpoint can produce is `406 Not Acceptable`
(`rdf_negotiation`), never a different format than was asked for; a wildcard, or no header, is the
endpoint's default. The `OpenAPI` document is served at `/api/openapi.json` and marks everything as
needing the bearer token except the operations that say `security(())` (health, SPARQL).

## What a response says about people, and how a client keeps a copy

A DTO never carries another person's identity provider id (`owner_subject` stays in the database,
where authorization reads it). It carries what the reader needs: `ResourceSummary.owned_by_me` (true
for the person asking) and the display name the owner was known by when they submitted. For a client
that keeps a copy, a resource answers with a weak `ETag` and `Last-Modified` made from `updated_at`
(`http_cache.rs`), `If-None-Match` gets a bodyless `304`, and `GET /resources?updated_since=` lists
what changed after a moment (read on from the last `updated_at` seen). Resources are never deleted
through the API yet; when they can be, a client that syncs will need a record of what is gone.

## The audit log: every write says who did it

`fair-data-point-server` keeps an admin-only log of who changed what and when (`audit.rs` records
it, `audit_log.rs` serves `GET /api/audit-log`). A new write handler there is not done until it
records itself:

- **In the change's own transaction.** Call `audit::record(&mut tx, &principal, &change)` before
  `tx.commit()`, so a change never commits without its entry and a rolled-back change leaves none.
  A handler that writes through `state.db` directly moves into a transaction to do this.
- **Refusals too.** Run the policy through `audit::refuse_unless(&state.db, &principal, allowed,
change)` instead of `?`: a `403` is recorded on a connection of its own, since the change's
  transaction is abandoned. A handler that checks the policy while already holding a transaction
  (`update` and `publish` lock the row first) rolls it back, then calls `audit::refused`: needing a
  second connection while holding the first lets a burst of refusals stall the whole pool.
- **Every effect of the change, not just the headline.** A save that also adds or drops schema links
  records those too (`resources::relink`), so an admin can find who unlinked a record.
- **Names, never values.** An edit lists the fields it changed (`audit::changed_fields` for a
  record), not what they held: a record's content must not become a second copy of personal data.
- **A new action is one line in `named_enum!`** plus the same name in the `audit_entries.action`
  `CHECK` list (a test compares the two, and another checks the `OpenAPI` document sends the same
  names). Reads are never logged; sign-ins are Keycloak's own event log.

Entries are kept for `AUDIT_LOG_RETENTION_DAYS` (required) and purged hourly, together with any
`users` row no entry refers to.
