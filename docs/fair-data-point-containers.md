# FAIR Data Point container images

The FAIR Data Point ships as two images, one per project. Both are built from the repository root,
carry nothing environment-specific, and are published to `ghcr.io/health-ri/` by
`.github/workflows/images.yml` (see "Publishing" in `docs/ncp-sync.md`; the `docker-build`,
`docker-tag` and `docker-push` targets work the same way here).

```bash
pnpm nx docker-build fair-data-point-server   # docker build -f apps/fair-data-point-server/Dockerfile ...
pnpm nx docker-build fair-data-point-client
```

Both images pin their base images by tag and digest, and their build context is an allow-list in
`Dockerfile.dockerignore` next to each Dockerfile (never `.env` files or build output).

## fair-data-point-server

- **Build:** `rust:1.98.0-slim-trixie`, the compiler of `rust-toolchain.toml` (bump both together),
  `cargo build --release --locked`.
- **Runtime:** `gcr.io/distroless/cc-debian13:nonroot`, no shell, user 65532, port 8081 (`PORT`).
- **Configuration:** the variables of `apps/fair-data-point-server/.env.example`, all required.
  Migrations run on startup.
- **State:** Postgres is the system of record. The triple store (`TRIPLE_STORE_DIR`) is an on-disk
  index derived from it; point it into `/data` (for example `/data/triple-store`) and mount a
  volume there to keep it between containers. A named volume inherits the owner of `/data`; a bind
  mount must be writable by user 65532.
- **Probes:** `GET /health` (the image has no shell, so there is no `HEALTHCHECK`; probe from the
  orchestrator).

```bash
docker run --rm -p 8081:8081 -v fdp-data:/data --env-file apps/fair-data-point-server/.env \
  -e TRIPLE_STORE_DIR=/data/triple-store fair-data-point-server
```

From inside a container `localhost` is the container itself: `DATABASE_URL` and
`KEYCLOAK_ISSUER_URL` must be addresses the container can reach. The issuer must also be the
address that appears in the tokens, which is the one the browser logs in at.

## fair-data-point-client

- **Build:** `node:24-trixie-slim`, `pnpm install --frozen-lockfile`, `nx build` (production).
- **Runtime:** `nginxinc/nginx-unprivileged` (1.31, nginx's mainline line), user `nginx`, port 8080, with one
  config file, `docker/nginx.conf`: unknown paths fall back to `index.html` (the app's routes),
  hashed scripts and styles are cached for good, everything else is not, plus three security
  headers.
- **Configuration:** the image holds no settings. The app fetches `config.json` before it starts
  and refuses to start if it is missing or incomplete (the console says which setting). The
  deployer supplies the file by mounting it over `/usr/share/nginx/html/config.json`, for example
  a Kubernetes ConfigMap or a Docker bind mount. The image deliberately ships no default: a
  deployment that forgets the file gets a 404 for it, not a client talking to `localhost`.

  ```json
  {
    "apiBaseUrl": "https://api.example.org",
    "keycloak": {
      "url": "https://auth.example.org",
      "realm": "healthri",
      "clientId": "fair-data-point-client"
    }
  }
  ```

  `apiBaseUrl` is the server's origin without a trailing slash and without `/api` (the client adds
  that). The code is `src/app/core/runtime-config.ts`.

```bash
docker run --rm -p 4200:8080 \
  -v ./config.json:/usr/share/nginx/html/config.json:ro \
  fair-data-point-client
```

The browser, not the container, calls the API and Keycloak, so those addresses are the ones the
user's browser can reach. The Keycloak client must list the client's own origin as a redirect URI
and web origin (the dev realm allows `http://localhost:4200`). The server answers any origin
(permissive CORS), so no origin is configured there.

Development needs no file of its own: `public/config.json` holds localhost values, and `nx serve`,
`nx serve-static` and the e2e and visual suites all use it. It is removed from the image at build
time. Unit tests get their settings from `src/testing/test-config.ts`.

## Deploying to the test environment

`.github/workflows/deploy-fdp-test.yml` rolls the images out to Azure Container Apps, the way
`Health-RI/fairdata-form` does: after `images.yml` publishes the commit's images (tagged with the
full SHA), it runs `az containerapp update --image ghcr.io/health-ri/<project>:<sha>` for the
server and the client, waits for the new revision to be ready, and probes it (`/health` for the
server, `/config.json` for the client). A project the commit did not change has no image for that
SHA and is skipped. It can also be run by hand (`workflow_dispatch`) with a commit SHA.

Nothing environment-specific is in the workflow. The `test` GitHub environment holds:

| Kind     | Name                                                                       |
| -------- | -------------------------------------------------------------------------- |
| secret   | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` (OIDC login) |
| variable | `AZURE_RESOURCE_GROUP`                                                     |
| variable | `FDP_SERVER_CONTAINER_APP`, `FDP_CLIENT_CONTAINER_APP`                     |
| variable | `FDP_SERVER_URL`, `FDP_CLIENT_URL` (origins, no trailing slash)            |

The Container Apps own their runtime settings (the server's variables, the client's mounted
`config.json`); the workflow only changes the image. Because `workflow_run` workflows run from the
default branch, this takes effect once the file is on `main`.
