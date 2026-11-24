# Setup

Everything you need to run the stack on your own machine: the toolchains, the local
infrastructure, and one application pair running against it.

## Prerequisites

- **Node.js 24** and **pnpm**. The version of pnpm is pinned in `package.json`'s
  `packageManager` field; `corepack enable` picks it up. `npm` and `yarn` are refused on purpose.
- **Rust**: `rust-toolchain.toml` pins the toolchain, and `rustup` installs it on first use.
- **Docker**, for Postgres and Keycloak.
- **uv**, only for these docs: it installs the pinned MkDocs toolchain (see
  [Documentation](documentation.md)).

## Install and start the infrastructure

```bash
pnpm install
docker compose up -d
```

`docker compose up -d` starts Postgres (a database and user per server) and Keycloak with the
`healthri` realm imported: the clients, the roles and a `testuser`/`testuser` login. The Keycloak
admin console is at <http://localhost:8080> (`admin`/`admin`).

## Run an application

Each Rust server reads its configuration from its own `.env`, copied from `.env.example` in the
same directory. Migrations run on startup; there is no separate migration step.

```bash
cp apps/fair-data-point-server/.env.example apps/fair-data-point-server/.env
pnpm nx serve fair-data-point-server
pnpm nx serve fair-data-point-client
```

`scripts/start-fdp-dev.sh` does all of the above for the FAIR Data Point in one command, and
`pnpm nx run seed-data:run` fills it with realistic development records.

## Ports

| Port | Service                    |     | Port | Service                    |
| ---- | -------------------------- | --- | ---- | -------------------------- |
| 8080 | Keycloak                   |     | 4200 | `fair-data-point-client`   |
| 5432 | Postgres                   |     | 4201 | `federated-catalog-client` |
| 8081 | `fair-data-point-server`   |     | 4202 | `data-request-client`      |
| 8082 | `federated-catalog-server` |     | 4203 | `portal-client`            |
| 8083 | `data-request-server`      |     | 8084 | `dataverse-mock`           |
| 8085 | `portal-server`            |     | 8087 | `ckan-mock`                |
| 8086 | `ncp-sync-server`          |     | 8088 | `ncp-dispatcher-mock`      |
| 8090 | These docs                 |     | 8089 | `piveau-mock`              |

The federated catalog's e2e suite also uses 8091 to 8093 for extra FAIR Data Points.
