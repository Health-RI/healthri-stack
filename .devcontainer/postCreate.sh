#!/usr/bin/env bash
# Runs once, when the devcontainer is first created. Gets the workspace to a fully working state
# without any manual setup steps beyond what AGENTS.md already documents for a non-devcontainer
# checkout - just automated.
set -euo pipefail

# corepack reads the exact pnpm version from package.json's "packageManager" field - no separate
# version to keep in sync here.
corepack enable
pnpm install

# Pre-warms the Cargo registry/cache against the pinned Cargo.lock so the first `cargo build`
# inside the container isn't also a first-time download.
cargo fetch

pnpm exec playwright install --with-deps chromium

# Each Rust server needs its own .env (AGENTS.md); seed it from .env.example if not already
# present, without clobbering any local customization a rebuild might otherwise overwrite.
for app in fair-data-point-server catalog-server; do
  env_file="apps/$app/.env"
  example_file="apps/$app/.env.example"
  if [ ! -f "$env_file" ] && [ -f "$example_file" ]; then
    cp "$example_file" "$env_file"
  fi
done
