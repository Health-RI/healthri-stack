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
- **Runtime:** `nginxinc/nginx-unprivileged` (stable line), user `nginx`, port 8080. Hashed scripts
  and styles are cached for a year; `index.html`, `config.js` and `silent-check-sso.html` are
  never cached; unknown paths fall back to `index.html` (the app's routes).
- **Configuration:** one image serves every environment. The production `environment.ts` reads
  `window.__FDP_CONFIG__`, which `config.js` sets before the app loads. At start the container
  writes `config.js` from these variables, all required (a missing or malformed one stops the
  container with a message, rather than serving a client pointed at the wrong place):

  | Variable             | Meaning                                                                |
  | -------------------- | ---------------------------------------------------------------------- |
  | `FDP_API_BASE_URL`   | the server's origin, no trailing slash, no `/api` (the client adds it) |
  | `KEYCLOAK_URL`       | Keycloak's base URL                                                    |
  | `KEYCLOAK_REALM`     | the realm, `healthri`                                                  |
  | `KEYCLOAK_CLIENT_ID` | `fair-data-point-client`                                               |

```bash
docker run --rm -p 4200:8080 \
  -e FDP_API_BASE_URL=http://localhost:8081 -e KEYCLOAK_URL=http://localhost:8080 \
  -e KEYCLOAK_REALM=healthri -e KEYCLOAK_CLIENT_ID=fair-data-point-client \
  fair-data-point-client
```

The browser, not the container, calls the API and Keycloak, so those addresses are the ones the
user's browser can reach. The Keycloak client must list the client's own origin as a redirect URI
and web origin (the dev realm allows `http://localhost:4200`). The server answers any origin
(permissive CORS), so no origin is configured there.

Development is unchanged: `nx serve` replaces `environment.ts` with `environment.development.ts`.
`public/config.js` holds localhost values for running the production build locally with
`pnpm nx serve-static fair-data-point-client`; the image overwrites it.
