# Development

Every project, Angular or Rust, is an Nx project, so building, testing and linting work the same
way across the repository.

## Commands

```bash
pnpm nx build <project>             # e.g. fair-data-point-client, fair-data-point-server, docs
pnpm nx serve <project>             # dev server (Angular), cargo run (Rust), mkdocs serve (docs)
pnpm nx test <project>
pnpm nx lint <project>              # eslint (Angular) / cargo clippy -D warnings (Rust)
pnpm nx run-many -t build,test,lint # every project
pnpm nx affected -t build,test,lint # only what changed against main
pnpm nx show projects               # list all projects
```

Prefer `nx` over calling `ng` or `cargo` directly: it caches results and knows which projects a
change affects.

## End-to-end tests

Playwright runs against the real stack; `docker compose up -d` is the only prerequisite, and
each app's Playwright config starts its own server and client.

```bash
pnpm exec playwright install --with-deps chromium
pnpm nx e2e fair-data-point-client
```

A change that adds a route, page or user-visible flow ships with its Playwright spec in the same
change.

## Conventions

The rules (pinned dependencies, maximally strict linting, privacy by design, no hardcoded
configuration, server-side paging) are in `AGENTS.md`. How to extend each kind of project is in
the skills under `.claude/skills/`:

| Skill                    | For                                                              |
| ------------------------ | ---------------------------------------------------------------- |
| `angular-keycloak-app`   | An Angular client under `apps/*-client` and its Keycloak wiring  |
| `rust-axum-sqlx-service` | A Rust service under `apps/*-server`, and the shared auth crates |
| `e2e-playwright-testing` | Playwright specs, and driving a running app in a browser         |

## Documenting as you build

A feature's documentation lands in the same pull request as the feature: its design decisions in
`docs/development/<feature>/index.md`, and what is left in its `remaining-work.md`. See
[Documentation](documentation.md).
