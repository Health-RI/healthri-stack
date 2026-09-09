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

# Each Rust server needs its own .env (AGENTS.md); seed it from .env.example if not already
# present, without clobbering any local customization a rebuild might otherwise overwrite.
for app in fair-data-point-server catalog-server; do
  env_file="apps/$app/.env"
  example_file="apps/$app/.env.example"
  if [ ! -f "$env_file" ] && [ -f "$example_file" ]; then
    cp "$example_file" "$env_file"
  fi
done
