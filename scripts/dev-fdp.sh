#!/usr/bin/env bash
# Spins up the FAIR Data Point pair (fair-data-point-server + fair-data-point-client) for local
# development. Brings up the shared Postgres/Keycloak infra (idempotent, see AGENTS.md) and then
# runs both continuous `serve` targets through Nx side by side.
set -euo pipefail

docker compose up -d
pnpm nx run-many -t serve -p fair-data-point-server,fair-data-point-client
