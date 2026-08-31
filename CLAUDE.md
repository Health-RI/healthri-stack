# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An Nx monorepo hosting several full-stack applications. Each application is a pair of
independently deployable projects:

- `apps/<name>-client` — an Angular (standalone components, esbuild) frontend.
- `apps/<name>-server` — a Rust (axum + sqlx/Postgres) backend.

Both halves of every pair authenticate against the same Keycloak realm (`healthri`). There is
currently one shared Rust library, `crates/keycloak-auth`, that both servers depend on for
validating Keycloak-issued JWTs; there is no shared code between the Angular apps yet.

Existing pairs: `fair-data-point-client`/`fair-data-point-server`,
`catalog-client`/`catalog-server`.

For the details of how to extend either half of a pair (scaffolding steps, dependency gotchas,
the Keycloak wiring), use the `angular-keycloak-app` and `rust-axum-sqlx-service` skills in
`.claude/skills/` rather than re-deriving them — they capture conventions and mistakes already
resolved once in this repo.

## Commands

Install JS/TS deps with pnpm (the workspace's package manager — `npm`/`yarn` will not respect
`pnpm-workspace.yaml`):

```
pnpm install
```

All JS/TS and Rust projects are registered as Nx projects, so task running is uniform. Prefer
`nx` over calling `ng`/`cargo` directly — it gives caching and `affected` graph support:

```
pnpm nx build <project>              # e.g. fair-data-point-client, fair-data-point-server
pnpm nx serve <project>               # dev server (Angular) / cargo run (Rust)
pnpm nx test <project>
pnpm nx lint <project>                 # eslint (Angular) / cargo clippy -D warnings (Rust)
pnpm nx run-many -t build,test,lint    # all projects
pnpm nx affected -t build,test,lint    # only what changed vs. main
pnpm nx show projects                  # list all projects
```

For the Rust side specifically, the underlying commands are plain Cargo, workspace-wide:

```
cargo build --workspace
cargo test -p <crate>                  # e.g. fair-data-point-server, keycloak-auth
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all
```

Local infrastructure (Postgres with a database+user per server, Keycloak with the `healthri`
realm auto-imported — two clients and a `testuser`/`testuser` login already seeded):

```
docker compose up -d
docker compose down            # add -v to also drop the postgres volume
```

Each Rust server needs its own `.env` (copy from `.env.example` in that app's directory) before
`nx serve`/`cargo run` — `sqlx::migrate!` runs automatically against `DATABASE_URL` on startup,
there is no separate migration step in dev.

## Architecture notes

**Nx + Cargo integration is hand-wired, not a plugin.** There is no official Nx plugin for
Cargo, so every Rust project's `project.json` uses the `nx:run-commands` executor to shell out
to `cargo <cmd> -p <crate-name>` — this is why `pnpm nx build fair-data-point-server` looks
like an Angular target but runs Cargo underneath. `implicitDependencies` on each server points
at `keycloak-auth` so `nx affected` reruns dependent servers when the shared crate changes;
Nx cannot infer this automatically the way it does for JS/TS import graphs.

**The workspace's root `tsconfig.json`/`tsconfig.base.json` intentionally do NOT use Nx's
"TS solution" project-references setup** (no root `tsconfig.json`, no `composite: true`). Nx's
`create-nx-workspace` defaults to that setup for pure-TS/JS workspaces, but `@nx/angular`
generators refuse to run against it (Angular's build tooling doesn't support TS project
references — see https://github.com/angular/angular/issues/37276). Don't reintroduce a root
`tsconfig.json` or flip on `composite` in `tsconfig.base.json`.

**Auth flow**: Angular apps use `keycloak-angular`'s functional API (`provideKeycloak` +
`includeBearerTokenInterceptor`) to attach a bearer token only to requests aimed at their own
paired API (scoped via `INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG`'s `urlPattern`), never
broadly. Rust servers validate that token via `crates/keycloak-auth`, which fetches and caches
the realm's JWKS and exposes an axum middleware + a `Claims` extractor — see that crate's
`lib.rs` for the whole implementation, it's small. Keycloak clients are public + PKCE (no
client secret in the Angular apps), configured per-app in
`tools/docker/keycloak/healthri-realm.json`, which also carries the `oidc-audience-mapper`
each client needs so its tokens' `aud` claim matches what the paired server expects.

**Ports** (local dev): Keycloak `8080`, Postgres `5432`, `fair-data-point-client` `4200`,
`fair-data-point-server` `8081`, `catalog-client` `4201`, `catalog-server` `8082`.

<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

## General Guidelines for working with Nx

- For navigating/exploring the workspace, invoke the `nx-workspace` skill first - it has patterns for querying projects, targets, and dependencies
- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- Prefix nx commands with the workspace's package manager (e.g., `pnpm nx build`, `npm exec nx test`) - avoids using globally installed CLI
- You have access to the Nx MCP server and its tools, use them to help the user
- For Nx plugin best practices, check `node_modules/@nx/<plugin>/PLUGIN.md`. Not all plugins have this file - proceed without it if unavailable.
- NEVER guess CLI flags - always check nx_docs or `--help` first when unsure

## Scaffolding & Generators

- For scaffolding tasks (creating apps, libs, project structure, setup), ALWAYS invoke the `nx-generate` skill FIRST before exploring or calling MCP tools

## When to use nx_docs

- USE for: advanced config options, unfamiliar flags, migration guides, plugin configuration, edge cases
- DON'T USE for: basic generator syntax (`nx g @nx/react:app`), standard commands, things you already know
- The `nx-generate` skill handles generator discovery internally - don't call nx_docs just to look up generator syntax

<!-- nx configuration end-->
