# The fair-data-point-server image. Build it from the repository root, which is the Cargo workspace:
#
#   docker build -f apps/fair-data-point-server/Dockerfile -t fair-data-point-server .
#
# (or `pnpm nx docker-build fair-data-point-server`). The build context is filtered by
# Dockerfile.dockerignore next to this file. Every setting is an environment variable (see
# .env.example); nothing environment-specific is baked into the image. Migrations are compiled
# into the binary and run on startup, as in development.

# The compiler matches rust-toolchain.toml: change both together. Pinned by tag and digest
# (multi-arch index), like every image in this repository.
FROM docker.io/library/rust:1.98.0-slim-trixie@sha256:17d1ba895198f9934c6314ec5346a0d5115372f3243390c3d731e242f35c2f27 AS build

# Use the image's toolchain as it is. With rust-toolchain.toml in the context, rustup would
# otherwise fetch clippy and rustfmt, which a build doesn't need.
ENV RUSTUP_TOOLCHAIN=1.98.0

# The triple store's oxrocksdb-sys compiles RocksDB (a C++ compiler; the slim image has none) and
# generates its Rust bindings with bindgen (libclang). Same two the devcontainer installs.
RUN apt-get update \
    && apt-get install -y --no-install-recommends g++ libclang-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace
COPY . .
# The cache mounts keep crates.io downloads and compiled dependencies between builds on the same
# machine; the binary is copied out because the target cache isn't part of the image.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/workspace/target \
    cargo build --release --locked -p fair-data-point-server --bin fair-data-point-server \
    && cp target/release/fair-data-point-server /usr/local/bin/fair-data-point-server

# The runtime image has no shell, so the data directory is made here and copied across with its
# owner. The same Debian release as the build stage, so glibc matches.
FROM build AS data
RUN mkdir /data

# glibc, libgcc and CA certificates, which is all the binary links against or reads; no shell and
# no package manager. Runs as the unprivileged user 65532.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:cc66d222f0a7ec996b78a99fe76a969bc80b539a5016ad866c14d1949bc6d0ab

# Links the image to its repository on GitHub (ghcr.io shows it there, and a workflow pushing with
# its GITHUB_TOKEN gets write access to the package through it).
LABEL org.opencontainers.image.source="https://github.com/Health-RI/healthri-stack"

COPY --from=build /usr/local/bin/fair-data-point-server /usr/local/bin/fair-data-point-server
# The triple store (an on-disk RDF index of every record) lives here when TRIPLE_STORE_DIR points
# into it, e.g. /data/triple-store. Mount a volume on /data to keep it between containers: the
# store is derived from Postgres, but rebuilding it is slow. A named volume starts with this
# directory's owner; a bind mount must be writable by user 65532.
COPY --from=data --chown=65532:65532 /data /data
VOLUME /data
EXPOSE 8081
ENTRYPOINT ["/usr/local/bin/fair-data-point-server"]
