# Deployment to the test environment

How the apps are deployed to the test environment on Azure Container Apps.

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
job at all. A registry error fails the plan (`scripts/image-digest.sh` tells "no such image" from an
outage), rather than reading as "no image" and silently skipping every app.

`<project>:main` only moves once every image of the run is published, so a run that fails halfway
leaves it where it was and the next run (or a re-run) publishes what was missed. Only the commit at
the head of main publishes: a run for an older commit, queued or re-run from the Actions page,
publishes nothing, so it can't move `<project>:main` backwards and roll the test environment back.

**Published is not deployed.** `<project>:main` records what was published, not what runs. If a
deploy fails, the next commit that leaves that app's inputs unchanged gets no image for it, and
nothing retries the rollout: re-run the failed Deploy to test run (or run it by hand with that
commit's SHA) once the cause is fixed. This is accepted to keep the deploy workflow free of
registry writes.

Whether an image would differ is decided by its **image key**, a hash of exactly what it is built
from (`scripts/image-key.sh`, run as each project's `image-key` Nx target). For a JS image that is
the files its `image-key` target's `inputs` name plus its npm dependencies; for a Rust server it is
its own crate (Dockerfile included), the workspace crates it uses and the part of `Cargo.lock` it
resolves to, so a new dependency of one crate doesn't rebuild every Rust image. Each image published from
main is kept as `<project>:key-<key>`, so it is built once per key; a commit whose key already has an image (a revert,
say) reuses it instead of building it again, and is still redeployed, since it differs from what
main had.

A new image project needs an `image-key` target next to its `docker-push` target, whose `inputs`
cover everything its `Dockerfile.dockerignore` lets in:

- An Angular client: `["production", "^production", "js-image-root"]`. `js-image-root` (in
  `nx.json`) names the root files the JS images copy that `sharedGlobals` doesn't already cover
  (`nx.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`); add any new root file a JS image's
  `Dockerfile.dockerignore` admits there.
- Storybook: `["storybook-content", "^storybook-content", "js-image-root"]`, stories included but
  tests left out.
- A Rust server: `["rust-image"]`, which is `Cargo.toml` (its release profile) and
  `externalDependencies: []`: without that, Nx counts every npm package as an input of an
  `nx:run-commands` target, so a pnpm-lock change would rebuild every Rust image. The script adds
  the crate, the workspace crates it uses and its slice of `Cargo.lock`.

An input left out means a change to it reuses a stale image, so name too much rather than too
little; `publish-images.sh` fails if the target is missing.

The images must stay single-platform, as plain `docker build` makes them: tags are copied with
`docker pull`/`tag`/`push`, which keeps the digest only for such an image, and "unchanged" is
decided by comparing digests. A multi-platform or attested image would never count as unchanged,
so every push would redeploy it.

## Publishing images by hand

`images.yml` also has a manual trigger (Actions, Images, Run workflow). Run on a ref, it gives every
project with a `docker-push` target an image for that commit, changed or not, reusing the image for
its key where one exists: use it to publish images for a commit the push trigger never tagged, then
run `deploy-test.yml` with that SHA. On main (its head) it also moves `<project>:main`, as a push
would. On any other branch it neither moves `<project>:main` nor records `key-*` images, so an
unreviewed branch can never supply an image that main later reuses. It is idempotent: a project that already has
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
    "project": "metadata-point-server",
    "container_app": "<container app name>",
    "url": "https://<origin, no trailing slash>",
    "probe_path": "/health"
  },
  {
    "project": "metadata-point-client",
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

Container Apps own their runtime settings (environment variables, mounted files such as the Metadata Point
client's `config.json`); the workflow only changes the image. `workflow_run` workflows run from the
default branch, so this takes effect once the file is on `main`.
