# Scripts

Small helper scripts for working on this repository: one to start the FAIR Data Point locally, a
check that runs with the linter, a generator for the design system page, and a one-off import of
the old healthdata.nl site.

Each script explains itself in a comment at its top; this page is the index.

## What's here

| Script                    | What it does                                                                                                                                                                                           | How to run it                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `start-fdp-dev.sh`        | Starts the FAIR Data Point on your machine in one go: starts Postgres and Keycloak if they aren't running, creates the server's `.env` the first time, then starts the server and the web client.      | `scripts/start-fdp-dev.sh`, from any folder                                                         |
| `check-ui-imports.mjs`    | Catches a page that uses one of the shared UI components without importing it. Angular doesn't notice: a button marked `uiButton` without the import simply shows as a plain, unstyled browser button. | Runs with `lint` for each web client and for Search builder UI (their `ui-imports` target)          |
| `build-design-system.mjs` | Builds the files of the Health-RI design system page from the theme, the same way every time.                                                                                                          | `pnpm nx run health-ri-theme:design-system` (publishing is a separate step; see the theme's README) |
| `crawl-healthdata.mjs`    | One-off: copies the content of healthdata.nl into the files the portal serves. Not part of any build; delete it once the portal is where the content lives.                                            | `node scripts/crawl-healthdata.mjs [outputDir]` (see `docs/development/portal/index.md`)            |

`start-fdp-dev.sh` creates `apps/fair-data-point-server/.env` from `.env.example` only when it is
missing; it never overwrites one. Ports, the `testuser`/`testuser` login and how to start the
other apps are on the documentation's Setup page (`docs/start/setup.md`).

## When a script belongs here

- **Here:** a single file that needs nothing beyond what the workspace already installs.
- **`tools/`:** a Rust tool for developers (see `AGENTS.md`).
- **`packages/` or `crates/`:** anything an app or library imports.

A script that runs as part of the build is called through an Nx target, never by hand, so its
result is cached and `nx affected` knows when to run it again.
