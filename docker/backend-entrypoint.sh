#!/bin/sh
set -eu

echo "[startup] Applying Drizzle migrations"
./node_modules/.bin/drizzle-kit migrate

if [ "$#" -gt 0 ]; then
  exec "$@"
fi

echo "[startup] Starting SIMS API server"
exec node dist/index.js
