# scripts

Small Node and shell scripts that support the workspace: a check or generator that an Nx target
runs, a one-off migration, a developer convenience. Each script's header comment describes its
design in full; this page is the index.

A script belongs here when it is a single file with no dependencies of its own beyond the
workspace's. A Rust dev tool goes in `tools/` (see AGENTS.md); logic that an app or library imports
goes in `packages/` or `crates/`. When a script runs as part of the build, call it through an Nx
target, not by hand, so it is cached and `nx affected` knows about it.

| Script                        | What it does                                                                                                                                                                                              | How it runs                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `start-metadata-point-dev.sh` | Starts the Metadata Point locally: brings up Postgres and Keycloak if they aren't running, creates `apps/metadata-point-server/.env` from `.env.example` on first use, then serves the server and client. | `scripts/start-metadata-point-dev.sh`, from any directory                                       |
| `ci-nx.sh`                    | Runs Nx targets for CI: `nx affected` against the target branch on a pull request, `nx run-many` (everything) otherwise.                                                                                  | `.github/workflows/ci.yml`; locally `scripts/ci-nx.sh "lint test" --projects=tag:type:rust`     |
| `publish-images.sh`           | Publishes every container image, building only those whose image key changed and reusing an earlier image for the same key.                                                                               | `.github/workflows/images.yml`                                                                  |
| `image-key.sh`                | Hashes what a project's container image is built from; for a Rust server that includes its slice of `Cargo.lock`, not the whole file.                                                                     | Each image project's `image-key` target (nx.json target defaults)                               |
| `image-digest.sh`             | Prints an image's digest in the registry, or nothing if it doesn't exist; fails on any other registry error.                                                                                              | `publish-images.sh` and `.github/workflows/deploy-test.yml`                                     |
| `check-ui-imports.mjs`        | Fails when a component template uses an `@health-ri/ui` primitive that the component doesn't import, which Angular itself compiles without complaint.                                                     | Each client's and `search-builder-ui`'s `ui-imports` target, which their `lint` depends on      |
| `check-docs-nav.mjs`          | Fails when a page in `docs/` is missing from the `nav` of `mkdocs.yml`, or the nav names a page that doesn't exist; Zensical builds such a page without a warning.                                        | The `docs` project's `check-nav` target, which its `build` depends on                           |
| `build-design-system.mjs`     | Generates the Health-RI design system artifact's files from `packages/health-ri-theme`, deterministically.                                                                                                | `pnpm nx run health-ri-theme:design-system` (publishing is separate, see that package's README) |
| `crawl-healthdata.mjs`        | One-off migration: crawls healthdata.nl into the static content files `portal-server` serves. Not part of any build; delete it once the portal is the system of record.                                   | `node scripts/crawl-healthdata.mjs [outputDir]` (see `docs/apps/portal.md`)                     |

`start-metadata-point-dev.sh` only creates `.env` when it is missing; it never overwrites one. Ports, the
seeded `testuser`/`testuser` login and the other apps' `serve` targets are in AGENTS.md's
"Commands" section.
