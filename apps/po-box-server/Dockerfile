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

# glibc, libgcc and CA certificates (which the calls to Atlassian and Anthropic need), and nothing
# else: no shell and no package manager. Runs as the unprivileged user 65532.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:cc66d222f0a7ec996b78a99fe76a969bc80b539a5016ad866c14d1949bc6d0ab

# Links the image to its repository on GitHub (ghcr.io shows it there, and a workflow pushing with
# its GITHUB_TOKEN gets write access to the package through it).
LABEL org.opencontainers.image.source="https://github.com/Health-RI/healthri-stack"

COPY --from=build /usr/local/bin/po-box-server /usr/local/bin/po-box-server
# The folder the fetched product text is kept in, and the setting that points the server at it. It
# is owned by the unprivileged user. Inside the container it is part of the container's own disk,
# which a restart, a new revision or a new image replaces with an empty one: a deployment that
# wants the text to outlast that mounts a volume at exactly this path (docs/po-box-containers.md
# has the Azure Container Apps steps); without one the server fetches the text again at start.
# There is deliberately no VOLUME instruction: it would make Docker create an anonymous volume per
# container, which looks like persistence and is not.
ENV PRODUCT_CONTEXT_DIR=/var/lib/po-box/context
COPY --from=build --chown=65532:65532 /context /var/lib/po-box/context
# The products and the Jira project, board and issue types each one maps to. It is committed, not
# a per-environment setting, so it ships in the image; point PRODUCTS_FILE at it, or mount another
# file over it. The server needs no other file and writes only to the folder below.
COPY --from=build /workspace/apps/po-box-server/products.json /etc/po-box/products.json
# Where a repository's files are fetched from (their text, raw.githubusercontent.com) and where
# GitHub's list of them is asked for (api.github.com). They are the same for every deployment, so
# the image sets them; the server itself has no default for either (tests and local development
# point them at the GitHub mock), and a deployment can still override them.
ENV GITHUB_RAW_BASE_URL=https://raw.githubusercontent.com \
    GITHUB_API_BASE_URL=https://api.github.com
EXPOSE 8094
ENTRYPOINT ["/usr/local/bin/po-box-server"]
