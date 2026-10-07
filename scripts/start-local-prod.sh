#!/usr/bin/env bash
# Local single-instance PRODUCTION start.
#
# Builds the compiled frontend + bundled Node server once, then runs the compiled
# server. No Vite/tsx are in the trading path. Use this (or `npm run start:local`)
# for a continuously-running local laptop deployment.
#
#   ./scripts/start-local-prod.sh
#
# For an always-on launchd daemon, run the compiled server directly:
#   NODE_ENV=production node dist/server.cjs   (after one `npm run build`).
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[start-local-prod] building compiled frontend + server..."
npm run build

echo "[start-local-prod] starting compiled server on PORT=${PORT:-3002} (NODE_ENV=production)..."
export NODE_ENV=production
exec node dist/server.cjs
