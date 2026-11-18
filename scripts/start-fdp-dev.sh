#!/bin/bash
# Starts the FAIR Data Point pair (fair-data-point-server + fair-data-point-client) for local
# development: brings up the shared Postgres/Keycloak infrastructure if it isn't running, creates
# the server's .env from .env.example on first use, then serves both projects side by side
# through Nx. Runnable from any directory.
set -e

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FDP_SERVER_DIR="$REPO_ROOT/apps/fair-data-point-server"

echo "🚀 Starting FDP dev server..."

# Ensure docker infrastructure is up
echo "📦 Checking docker infrastructure..."
if ! docker compose -f "$REPO_ROOT/docker-compose.yml" ps | grep -q "postgres"; then
  echo "   Starting docker services..."
  docker compose -f "$REPO_ROOT/docker-compose.yml" up -d
else
  echo "   Docker services already running"
fi

# Ensure .env file exists
if [ ! -f "$FDP_SERVER_DIR/.env" ]; then
  echo "📄 Creating .env from .env.example..."
  cp "$FDP_SERVER_DIR/.env.example" "$FDP_SERVER_DIR/.env"
else
  echo "   .env file exists"
fi

# Start both dev servers
echo "▶️  Starting fair-data-point-client and fair-data-point-server..."
cd "$REPO_ROOT"
pnpm nx run-many -t serve --projects=fair-data-point-client,fair-data-point-server
