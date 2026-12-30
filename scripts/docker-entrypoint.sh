#!/bin/sh
# MAKOS container entrypoint — first-boot schema push, then the server.
set -e

: "${DATABASE_URL:=file:/app/data/makos.db}"

mkdir -p /app/data /app/storage /app/db

# ── First boot / upgrade: apply the Prisma schema to the database ──
# SQLite: the file lives in the /app/data volume. Postgres: DATABASE_URL
# points at the compose service and this creates the tables idempotently.
echo "[makos] applying database schema…"
node node_modules/prisma/build/index.js db push --skip-generate --accept-data-loss 2>&1 | sed 's/^/[prisma] /' || {
  echo "[makos] WARNING: schema push failed — the server will start anyway;" >&2
  echo "[makos]          check DATABASE_URL and restart once the database is reachable." >&2
}

# ── Secrets vault: MAKOS_SECRET drives credential encryption at rest. ──
if [ -z "$MAKOS_SECRET" ]; then
  echo "[makos] NOTE: MAKOS_SECRET is not set; the deployment will generate a" >&2
  echo "[makos]       per-installation vault key at /app/data/.orgvault.key." >&2
  echo "[makos]       Set MAKOS_SECRET in .env for stable, portable encryption." >&2
fi

echo "[makos] starting server on :${PORT:-3000}"
exec "$@"
