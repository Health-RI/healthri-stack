#!/usr/bin/env bash
# Runs every time the devcontainer starts (not just on first creation). Brings up the local
# infrastructure (Postgres + Keycloak) the same way AGENTS.md documents for a non-devcontainer
# checkout - `docker compose up -d` is idempotent, so this is safe to rerun on every start.
set -euo pipefail

# The docker-in-docker feature starts its own dockerd asynchronously alongside container
# startup; wait for it rather than racing a `docker compose` call against a daemon that isn't
# up yet.
until docker info >/dev/null 2>&1; do
  sleep 1
done

docker compose up -d
