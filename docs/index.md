# Health-RI stack

An Nx monorepo of full-stack applications for Health-RI: each one an Angular client and a Rust
(axum + sqlx/Postgres) server, all authenticated against the same Keycloak realm.

## Applications

| Application                                                 | Client                     | Server                     | What it is                                                                            |
| ----------------------------------------------------------- | -------------------------- | -------------------------- | ------------------------------------------------------------------------------------- |
| [FAIR Data Point](development/fair-data-point/index.md)     | `fair-data-point-client`   | `fair-data-point-server`   | Publishes metadata records validated against versioned SHACL schemas, open to anyone. |
| [Federated Catalog](development/federated-catalog/index.md) | `federated-catalog-client` | `federated-catalog-server` | Searches several FAIR Data Points live, without harvesting them.                      |
| [Data Request Service](development/data-request/index.md)   | `data-request-client`      | `data-request-server`      | The national data request service; Dataverse is the system of record.                 |
| [Portal](development/portal/index.md)                       | `portal-client`            | `portal-server`            | The national health data portal, a one-to-one rewrite of healthdata.nl.               |
| [NCP Sync](development/ncp-sync/index.md)                   |                            | `ncp-sync-server`          | Pushes an organisation's Piveau datasets to the National Contact Point.               |

Shared code lives in `packages/` (TypeScript and Sass, see [Packages](packages/index.md)) and
`crates/` (Rust); dev tooling and mocks of external APIs live in `tools/`.

## Where to start

- [Setup](start/setup.md): get the stack running locally.
- [Development](start/development.md): the commands and conventions for changing it.
- [Documentation](start/documentation.md): how these pages are built and how to add one.

`AGENTS.md` in the repository root holds the full architecture notes and engineering rules, and
`.claude/skills/` the step-by-step conventions for each kind of project. These pages describe
what each application is and where it stands; those files describe how to build on it.
