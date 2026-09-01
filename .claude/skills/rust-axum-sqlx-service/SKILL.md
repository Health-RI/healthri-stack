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
   unused `PORT` (8081 and 8082 are taken) — this gives you `build`/`serve`/`test`/`lint`/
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
  of a public `/health` route plus an `/api` sub-router behind auth.
- Handlers pull the authenticated user via the `Claims` extractor
  (`async fn handler(claims: Claims) -> ...`), not by reaching into request extensions manually.
- `issuer_url` must match the token's `iss` claim byte-for-byte (including scheme and port);
  when testing against the local docker-compose Keycloak this is
  `http://localhost:8080/realms/healthri`.
- Audience validation is opt-in (`KeycloakConfig.audience: Option<String>`). If you set it,
  the corresponding Keycloak client needs an `oidc-audience-mapper` protocol mapper including
  its own client ID in the token's `aud` claim — Keycloak does not do this by default.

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

Get a test token and hit a protected route:

```
TOKEN=$(curl -s -X POST http://localhost:8080/realms/healthri/protocol/openid-connect/token \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "grant_type=password&client_id=<name>-client&username=testuser&password=testuser" \
  | jq -r .access_token)
curl -H "Authorization: Bearer $TOKEN" http://localhost:<port>/api/me
```
