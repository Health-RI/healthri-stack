# healthri-stack

An Nx monorepo for full-stack applications pairing an Angular frontend with a Rust
(axum + sqlx/Postgres) backend, authenticated via Keycloak.

## Stack

- **Frontend**: Angular (standalone components, esbuild), one app per product under
  `apps/<name>-client`.
- **Backend**: Rust, axum + sqlx against Postgres, one service per product under
  `apps/<name>-server`.
- **Auth**: Keycloak. Angular apps use `keycloak-angular`; Rust services validate tokens via
  the shared `crates/keycloak-auth` library.
- **Monorepo tooling**: Nx (pnpm workspaces for the JS/TS side), a Cargo workspace for the
  Rust side, wired together so `nx build`/`test`/`lint`/`serve` work uniformly across both.

Current apps: `fair-data-point`, `federated-catalog`, `data-request` and `portal` (each a
`-client` + `-server` pair), plus `ncp-sync-server` on its own.

## Getting started

```sh
pnpm install
docker compose up -d                              # Postgres + Keycloak (realm auto-imported)
cp apps/fair-data-point-server/.env.example apps/fair-data-point-server/.env
pnpm nx serve fair-data-point-server               # http://localhost:8081
pnpm nx serve fair-data-point-client                # http://localhost:4200
```

Log in with `testuser` / `testuser` (seeded in the `healthri` Keycloak realm), or manage
users/clients at the Keycloak admin console: http://localhost:8080 (`admin`/`admin`).

## Common commands

```sh
pnpm nx run-many -t build,test,lint     # everything
pnpm nx affected -t build,test,lint     # only what changed
pnpm nx show projects                   # list all projects
cargo test --workspace                  # Rust tests directly, bypassing Nx
pnpm nx e2e fair-data-point-client      # Playwright e2e, against the real stack
```

## Documentation

The documentation site (MkDocs + Material) lives in `docs/`: each application's design decisions
and remaining work, the shared packages, and how to get started.

```sh
pnpm nx serve docs                      # http://localhost:8090 (needs uv)
```

See [AGENTS.md](./AGENTS.md) for the full architecture rundown, and
`.claude/skills/angular-keycloak-app` / `.claude/skills/rust-axum-sqlx-service` /
`.claude/skills/e2e-playwright-testing` for the conventions to follow when extending any part
of it.
