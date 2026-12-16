# Metadata Point container images

The Metadata Point ships as two images, one per project.

Both are built from the repository root, carry nothing environment-specific, and are published to `ghcr.io/health-ri/` by
`.github/workflows/images.yml` (see "Publishing" in `docs/apps/ncp-sync.md`; the `docker-build`,
`docker-tag` and `docker-push` targets work the same way here). Each also has an `image-key` target,
which decides whether a push needs a new image at all; see "Only changed apps are redeployed" in
`docs/deployment/test-environment.md`.

```bash
pnpm nx docker-build metadata-point-server   # docker build -f apps/metadata-point-server/Dockerfile ...
pnpm nx docker-build metadata-point-client
```

Both images pin their base images by tag and digest, and their build context is an allow-list in
`Dockerfile.dockerignore` next to each Dockerfile (never `.env` files or build output).

## metadata-point-server

- **Build:** `rust:1.98.0-slim-trixie`, the compiler of `rust-toolchain.toml` (bump both together),
  `cargo build --release --locked`.
- **Runtime:** `gcr.io/distroless/cc-debian13:nonroot`, no shell, user 65532, port 8081 (`PORT`).
- **Configuration:** the variables of `apps/metadata-point-server/.env.example`, all required.
  Migrations run on startup.
- **State:** Postgres is the system of record. The triple store (`TRIPLE_STORE_DIR`) is an on-disk
  index derived from it; point it into `/data` (for example `/data/triple-store`) and mount a
  volume there to keep it between containers. A named volume inherits the owner of `/data`; a bind
  mount must be writable by user 65532.
- **Probes:** `GET /health` (the image has no shell, so there is no `HEALTHCHECK`; probe from the
  orchestrator).

```bash
docker run --rm -p 8081:8081 -v metadata-point-data:/data --env-file apps/metadata-point-server/.env \
  -e TRIPLE_STORE_DIR=/data/triple-store metadata-point-server
```

From inside a container `localhost` is the container itself: `DATABASE_URL` and
`KEYCLOAK_ISSUER_URL` must be addresses the container can reach. The issuer must also be the
address that appears in the tokens, which is the one the browser logs in at.

## metadata-point-client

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
      "clientId": "metadata-point-client"
    }
  }
  ```

  `apiBaseUrl` is the server's origin without a trailing slash and without `/api` (the client adds
  that). The code is `src/app/core/runtime-config.ts`.

```bash
docker run --rm -p 4200:8080 \
  -v ./config.json:/usr/share/nginx/html/config.json:ro \
  metadata-point-client
```

The browser, not the container, calls the API and Keycloak, so those addresses are the ones the
user's browser can reach. The Keycloak client must list the client's own origin as a redirect URI
and web origin (the dev realm allows `http://localhost:4200`). The server answers any origin
(permissive CORS), so no origin is configured there.

Development needs no file of its own: `public/config.json` holds localhost values, and `nx serve`,
`nx serve-static` and the e2e and visual suites all use it. It is removed from the image at build
time. Unit tests get their settings from `src/testing/test-config.ts`.

## Deploying

The images are rolled out to the test environment like every other app's; see
`docs/deployment/test-environment.md`. The server is probed at `/health`, the client at `/config.json` (it refuses
to start without it).
