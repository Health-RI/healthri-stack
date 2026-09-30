#!/usr/bin/env bash
# Runs once, when the devcontainer is first created. Gets the workspace to a fully working state
# without any manual setup steps beyond what AGENTS.md already documents for a non-devcontainer
# checkout - just automated.
set -euo pipefail

# node_modules, target, and ~/.claude are all fresh named volumes (devcontainer.json) - Docker
# creates a new volume's mount point owned by root regardless of the image's default user, so
# without this, both the Rust/JS toolchains and the Claude Code extension's own login (running as
# the unprivileged remoteUser) fail with EACCES the first time any of them is written to.
sudo mkdir -p node_modules target "$HOME/.claude"
sudo chown vscode:vscode node_modules target "$HOME/.claude"

# triple-store's oxrocksdb-sys build script needs libclang (via bindgen) to generate RocksDB's
# Rust API bindings - not present in the base image. devcontainer.json's LIBCLANG_PATH points at
# where this specific package puts it; see the comment there if a base image bump ever changes
# Ubuntu's default LLVM major version out from under that path.
sudo apt-get update -qq
sudo apt-get install -y -qq libclang-dev

# corepack reads the exact pnpm version from package.json's "packageManager" field - no separate
# version to keep in sync here.
corepack enable
# node_modules now lives on its own named volume (devcontainer.json), so this should always find
# it empty or already Linux-native; --force is a safety net against pnpm's interactive
# "remove and reinstall from scratch?" confirmation regardless, which has no stdin to answer in
# this non-interactive context.
pnpm install --force

# Pre-warms the Cargo registry/cache against the pinned Cargo.lock so the first `cargo build`
# inside the container isn't also a first-time download.
cargo fetch

pnpm exec playwright install --with-deps chromium

# Each Rust server (and tools/seed-data) needs its own .env (AGENTS.md); seed it from
# .env.example if not already present, without clobbering any local customization a rebuild
# might otherwise overwrite.
for dir in apps/fair-data-point-server apps/federated-catalog-server tools/seed-data; do
  env_file="$dir/.env"
  example_file="$dir/.env.example"
  if [ ! -f "$env_file" ] && [ -f "$example_file" ]; then
    cp "$example_file" "$env_file"
  fi
done
