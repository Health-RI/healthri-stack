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

Current apps: `metadata-point-client` + `metadata-point-server`,
`federated-catalog-client` + `federated-catalog-server`.

## Getting started

```sh
pnpm install
docker compose up -d                              # Postgres + Keycloak (realm auto-imported)
cp apps/metadata-point-server/.env.example apps/metadata-point-server/.env
pnpm nx serve metadata-point-server               # http://localhost:8081
pnpm nx serve metadata-point-client                # http://localhost:4200
```

Container images for the Metadata Point (server and client) are described in
`docs/deployment/metadata-point-containers.md`.

Log in with `testuser` / `testuser` (seeded in the `healthri` Keycloak realm), or manage
users/clients at the Keycloak admin console: http://localhost:8080 (`admin`/`admin`).

## Common commands

```sh
pnpm nx run-many -t build,test,lint     # everything
pnpm nx affected -t build,test,lint     # only what changed
pnpm nx show projects                   # list all projects
cargo test --workspace                  # Rust tests directly, bypassing Nx
pnpm nx e2e metadata-point-client      # Playwright e2e, against the real stack
```

## Documentation site

The Markdown files in `docs/` also build into a documentation site with
[Zensical](https://zensical.org/), the successor of Material for MkDocs, which reads `mkdocs.yml`.
Its toolchain is Python, pinned in
`docs/pyproject.toml` and `docs/uv.lock`, and runs through [uv](https://docs.astral.sh/uv/), the
one extra tool you need:

```sh
pnpm nx serve docs        # http://localhost:8090, reloads as you edit
pnpm nx build docs        # the static site in dist/docs; a broken link or anchor fails it
```

Each tab of the site is a folder in `docs/` (`apps/`, `front-end/`, `development/`,
`deployment/`). A new page goes in the folder of its tab and also needs a line in the `nav` of
`mkdocs.yml`, or the build fails (`scripts/check-docs-nav.mjs`).

After a change to `docs/pyproject.toml`, restart `nx serve docs`: a running server keeps the old
environment, and its page stops loading until it is restarted.

See [AGENTS.md](https://github.com/Health-RI/healthri-stack/blob/main/AGENTS.md) for the full architecture rundown, and
`.claude/skills/angular-keycloak-app` / `.claude/skills/rust-axum-sqlx-service` /
`.claude/skills/e2e-playwright-testing` for the conventions to follow when extending any part
of it.
