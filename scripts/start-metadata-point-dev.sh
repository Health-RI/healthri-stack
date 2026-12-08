#!/bin/bash
# Starts the Metadata Point pair (metadata-point-server + metadata-point-client) for local
# development: brings up the shared Postgres/Keycloak infrastructure if it isn't running, creates
# the server's .env from .env.example on first use, then serves both projects side by side
# through Nx. Runnable from any directory.
set -e

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
METADATA_POINT_SERVER_DIR="$REPO_ROOT/apps/metadata-point-server"

echo "🚀 Starting Metadata Point dev server..."

# Ensure docker infrastructure is up
echo "📦 Checking docker infrastructure..."
if ! docker compose -f "$REPO_ROOT/docker-compose.yml" ps | grep -q "postgres"; then
  echo "   Starting docker services..."
  docker compose -f "$REPO_ROOT/docker-compose.yml" up -d
else
  echo "   Docker services already running"
fi

# Ensure .env file exists
if [ ! -f "$METADATA_POINT_SERVER_DIR/.env" ]; then
  echo "📄 Creating .env from .env.example..."
  cp "$METADATA_POINT_SERVER_DIR/.env.example" "$METADATA_POINT_SERVER_DIR/.env"
else
  echo "   .env file exists"
fi

# Start both dev servers
echo "▶️  Starting metadata-point-client and metadata-point-server..."
cd "$REPO_ROOT"
pnpm nx run-many -t serve --projects=metadata-point-client,metadata-point-server
