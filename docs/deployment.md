# Deployment to the test environment

`.github/workflows/deploy-test.yml` rolls containerised apps out to Azure Container Apps, the way
`Health-RI/fairdata-form` does: after `images.yml` publishes a commit's images (tagged with the
full SHA, `ghcr.io/health-ri/<project>:<sha>`), it runs `az containerapp update --image ...`, waits
for the new revision to be ready, and probes the app. It can also be run by hand
(`workflow_dispatch`) with a commit SHA.

The workflow names no app. Every app is deployed the same way, so a new one is a new entry in
configuration, not a change to the workflow.

## Only changed apps are redeployed

`images.yml` (through `scripts/publish-images.sh`) gives a push's commit a
`ghcr.io/health-ri/<project>:<sha>` image only for the projects whose image would differ from the
last one published from main (`<project>:main`). The plan job keeps the configured apps that have an
image for the commit and drops the rest, so an unchanged app keeps its running revision and gets no
job at all.

Whether an image would differ is decided by its **image key**, a hash of exactly what it is built
from (`scripts/image-key.sh`, run as each project's `image-key` Nx target). For a JS image that is
the files its `image-key` target's `inputs` name plus its npm dependencies; for a Rust server it is
its own crate (Dockerfile included), the workspace crates it uses and the part of `Cargo.lock` it
resolves to, so a new dependency of one crate doesn't rebuild every Rust image. Each image is built
once per key and kept as `<project>:key-<key>`; a commit whose key already has an image (a revert,
say) reuses it instead of building it again, and is still redeployed, since it differs from what
main had.

A new image project needs an `image-key` target next to its `docker-push` target, whose `inputs`
cover everything its Dockerfile copies in: `["production", "^production"]` for an Angular client,
`["{workspaceRoot}/Cargo.toml", {"externalDependencies": []}]` for a Rust server (the script covers
the rest). An input left out means a change to it reuses a stale image, so name too much rather
than too little; `publish-images.sh` fails if the target is missing.

## Publishing images by hand

`images.yml` also has a manual trigger (Actions, Images, Run workflow). Run on a ref, it gives every
project with a `docker-push` target an image for that commit, changed or not, reusing the image for
its key where one exists: use it to publish images for a commit the push trigger never tagged, then
run `deploy-test.yml` with that SHA. It is idempotent: a project that already has
`ghcr.io/health-ri/<project>:<sha>` is skipped, never rebuilt or overwritten, so re-running is always
safe.

## Configuration

The `test` GitHub environment holds:

| Kind     | Name                                                                       |
| -------- | -------------------------------------------------------------------------- |
| secret   | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` (OIDC login) |
| variable | `AZURE_RESOURCE_GROUP`                                                     |
| variable | `DEPLOYMENTS`: one entry per deployed app (below)                          |

```json
[
  {
    "project": "fair-data-point-server",
    "container_app": "<container app name>",
    "url": "https://<origin, no trailing slash>",
    "probe_path": "/health"
  },
  {
    "project": "fair-data-point-client",
    "container_app": "<container app name>",
    "url": "https://<origin>",
    "probe_path": "/config.json"
  }
]
```

- **`project`**: the Nx project, which is also the image name.
- **`probe_path`**: a path that answers `200` once the app is healthy.

An app with a `docker-push` target but no entry is simply not deployed. The Azure federated
credential's subject is `environment:test`.

Container Apps own their runtime settings (environment variables, mounted files such as the FDP
client's `config.json`); the workflow only changes the image. `workflow_run` workflows run from the
default branch, so this takes effect once the file is on `main`.
