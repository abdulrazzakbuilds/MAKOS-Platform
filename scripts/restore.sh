#!/usr/bin/env bash
# MAKOS restore - unpacks a backup archive produced by scripts/backup.sh.
#   scripts/restore.sh backups/makos-backup-YYYYMMDD-HHMMSS.tar.gz
set -euo pipefail
[ "${1:-}" = "" ] && { echo "usage: scripts/restore.sh <backup.tar.gz>"; exit 1; }
[ -f "$1" ] || { echo "backup file not found: $1"; exit 1; }
echo "Stopping MAKOS…"
docker compose down >/dev/null 2>&1 || true
echo "Restoring $1…"
tar -xzf "$1"
echo "Starting MAKOS…"
docker compose up -d --wait
echo "Restore complete - verify your data, then re-check Organization → Security."
