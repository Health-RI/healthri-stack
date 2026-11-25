# The fair-data-point-client image. Build it from the repository root, which is the pnpm/Nx
# workspace:
#
#   docker build -f apps/fair-data-point-client/Dockerfile -t fair-data-point-client .
#
# (or `pnpm nx docker-build fair-data-point-client`). The build context is filtered by
# Dockerfile.dockerignore next to this file. The image holds the production build and nginx and
# nothing environment-specific: the API's and Keycloak's addresses are in a config.json that the
# deployer mounts over /usr/share/nginx/html/config.json, so the image that was tested is the
# image that runs. Without that file the client says so instead of starting.

# Node matches package.json's `engines`; pnpm is the version its `packageManager` names, which
# Corepack (part of this image) fetches. Pinned by tag and digest (multi-arch index), like every
# image in this repository.
FROM docker.io/library/node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4 AS build

ENV CI=true \
    NX_DAEMON=false \
    PNPM_HOME=/pnpm
RUN corepack enable

WORKDIR /workspace
COPY . .
# The cache mount keeps pnpm's content-addressable store between builds on the same machine.
RUN --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
RUN pnpm nx build fair-data-point-client --configuration=production \
    # public/config.json holds this machine's development values. The image must not carry them:
    # a deployment that forgets its own config.json should fail, not talk to localhost.
    && rm dist/apps/fair-data-point-client/browser/config.json

# Pinned by tag and digest: the latest release, from nginx's mainline line (an odd minor version).
# Runs as the unprivileged user `nginx` (101) and listens on 8080.
FROM docker.io/nginxinc/nginx-unprivileged:1.31.7-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e

# Links the image to its repository on GitHub (ghcr.io shows it there, and a workflow pushing with
# its GITHUB_TOKEN gets write access to the package through it).
LABEL org.opencontainers.image.source="https://github.com/Health-RI/healthri-stack"

COPY apps/fair-data-point-client/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/dist/apps/fair-data-point-client/browser /usr/share/nginx/html

EXPOSE 8080
