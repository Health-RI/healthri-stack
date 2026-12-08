# Deployment to the test environment

`.github/workflows/deploy-test.yml` rolls containerised apps out to Azure Container Apps, the way
`Health-RI/fairdata-form` does: after `images.yml` publishes a commit's images (tagged with the
full SHA, `ghcr.io/health-ri/<project>:<sha>`), it runs `az containerapp update --image ...`, waits
for the new revision to be ready, and probes the app. It can also be run by hand
(`workflow_dispatch`) with a commit SHA.

The workflow names no app. Every app is deployed the same way, so a new one is a new entry in
configuration, not a change to the workflow.

## Only affected apps are redeployed

`images.yml` builds exactly the projects a push affects (`nx affected -t docker-push`). The plan job
keeps the configured apps that have an image for the commit and drops the rest, so an unchanged
app keeps its running revision and gets no job at all.

## Publishing images by hand

`images.yml` also has a manual trigger (Actions, Images, Run workflow). Run on a ref it builds
every project with a `docker-push` target, not only the affected ones: use it to publish images for
a commit the push trigger never built, then run `deploy-test.yml` with that SHA. It is idempotent:
a project that already has `ghcr.io/health-ri/<project>:<sha>` is skipped, never rebuilt or
overwritten, so re-running is always safe.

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
