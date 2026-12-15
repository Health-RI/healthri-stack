# The po-box-server image. Build it from the repository root, which is the Cargo workspace:
#
#   docker build -f apps/po-box-server/Dockerfile -t po-box-server .
#
# (or `pnpm nx docker-build po-box-server`). The build context is filtered by
# Dockerfile.dockerignore next to this file. Every setting is an environment variable (see
# .env.example); nothing environment-specific is baked into the image. The server keeps no
# database, but it does keep its sessions and each person's Atlassian tokens in memory, so run
# exactly one instance of it (see docs/po-box-containers.md).

# The compiler matches rust-toolchain.toml: change both together. Pinned by tag and digest
# (multi-arch index), like every image in this repository.
FROM docker.io/library/rust:1.98.0-slim-trixie@sha256:17d1ba895198f9934c6314ec5346a0d5115372f3243390c3d731e242f35c2f27 AS build

# Use the image's toolchain as it is. With rust-toolchain.toml in the context, rustup would
# otherwise fetch clippy and rustfmt, which a build doesn't need.
ENV RUSTUP_TOOLCHAIN=1.98.0

WORKDIR /workspace
COPY . .
# The cache mounts keep crates.io downloads and compiled dependencies between builds on the same
# machine; the binary is copied out because the target cache isn't part of the image.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/workspace/target \
    cargo build --release --locked -p po-box-server --bin po-box-server \
    && cp target/release/po-box-server /usr/local/bin/po-box-server
# An empty folder, to be copied into the runtime image with the unprivileged user as its owner (the
# runtime image has no shell to create one).
RUN mkdir /context

# Repomix, which the server runs over a product's source (src/repomix.rs), and the Node that runs
# it. Node is the same pinned image as po-box-client's, and Repomix is installed from its own
# lockfile (apps/po-box-server/repomix), so the image holds exactly the versions that were reviewed
# and nothing that was published since.
FROM docker.io/library/node:24.22.3-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4 AS repomix
ENV CI=true \
    PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /repomix
COPY apps/po-box-server/repomix/package.json apps/po-box-server/repomix/pnpm-lock.yaml ./
RUN --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-workspace --store-dir /pnpm/store

# glibc, libgcc, libstdc++ (which the copied Node binary links against) and CA certificates (which
# the calls to Atlassian and Anthropic need), and nothing else: no shell and no package manager. Runs as the unprivileged user 65532.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:cc66d222f0a7ec996b78a99fe76a969bc80b539a5016ad866c14d1949bc6d0ab

# Links the image to its repository on GitHub (ghcr.io shows it there, and a workflow pushing with
# its GITHUB_TOKEN gets write access to the package through it).
LABEL org.opencontainers.image.source="https://github.com/Health-RI/healthri-stack"

COPY --from=build /usr/local/bin/po-box-server /usr/local/bin/po-box-server
# Node and Repomix, and the settings that tell the server where they are. Distroless has no shell
# and no `env`, so the server starts Node by this path and never through a script's shebang.
COPY --from=repomix /usr/local/bin/node /usr/local/bin/node
COPY --from=repomix /repomix/node_modules /opt/repomix/node_modules
ENV NODE_BIN=/usr/local/bin/node \
    REPOMIX_ENTRY=/opt/repomix/node_modules/repomix/bin/repomix.cjs
# The folder the built product text (and the record of what it was built from) is kept in, and the setting
# that points the server at it. It is owned by the unprivileged user. Inside the container it is
# part of the container's own disk, which a restart, a new revision or a new image replaces with an
# empty one: a deployment that wants the text to outlast that mounts a volume at exactly this path;
# without one the server builds the text again the first time someone opens a chat for a product.
# There is deliberately no VOLUME instruction: it would make Docker create an anonymous volume per
# container, which looks like persistence and is not.
ENV PRODUCT_CONTEXT_DIR=/var/lib/po-box/context
COPY --from=build --chown=65532:65532 /context /var/lib/po-box/context
# The products and the Jira projects (boards) each one writes tickets to. It is committed, not a
# per-environment setting, so it ships in the image as the seed: point PRODUCTS_SEED_FILE at it. It
# is read only when the database holds no products yet, to fill it; after that the products are
# edited in PO Box and live in the database. Besides the folder above the server writes, while a
# product's text is built, to scratch space in the container's temporary folder (removed when the
# build ends).
COPY --from=build /workspace/apps/po-box-server/products.json /etc/po-box/products.json
# The team's difficulty matrix (the story-point values and what each stands for). Committed like the
# products, so it ships in the image; point DIFFICULTY_MATRIX_FILE at it, or mount another file over
# it. The server refuses to start on a matrix with a missing or repeated point value.
COPY --from=build /workspace/apps/po-box-server/difficulty-matrix.json /etc/po-box/difficulty-matrix.json
# Where the commit a repository is at is asked for (api.github.com), where its source is downloaded
# from (codeload.github.com), and how long a check counts: a day. They are the same for every
# deployment, so the image sets them; the server itself has no default for any of them (tests and
# local development point the addresses at the GitHub mock), and a deployment can still override
# them.
ENV GITHUB_API_BASE_URL=https://api.github.com \
    GITHUB_ARCHIVE_BASE_URL=https://codeload.github.com \
    PRODUCT_CONTEXT_CHECK_SECS=86400 \
    ALLOWED_GITHUB_ORGS=Health-RI,FairDataTeam,GenomicDataInfrastructure
EXPOSE 8094
ENTRYPOINT ["/usr/local/bin/po-box-server"]
