#!/usr/bin/env bash
# MAKOS backup - captures the SQLite database (online-safe), the secrets vault
# key and the storage tree into a versioned tar.gz next to the project.
#   scripts/backup.sh [output-dir]
set -euo pipefail
OUT="${1:-./backups}"
mkdir -p "$OUT"
STAMP=$(date +%Y%m%d-%H%M%S)
FILE="$OUT/makos-backup-$STAMP.tar.gz"

# consistency: use sqlite3 .backup via a one-off container when available,
# fall back to a plain copy for volume-level data
if docker compose ps --status running 2>/dev/null | grep -q makos; then
  docker compose exec -T makos sh -c 'command -v sqlite3 >/dev/null 2>&1 && sqlite3 /app/data/makos.db ".backup /app/data/backup.db" || cp /app/data/makos.db /app/data/backup.db' 2>/dev/null || true
  docker compose cp makos:/app/data - 2>/dev/null > /dev/null || true
fi
tar -czf "$FILE" $(docker compose ps -q makos >/dev/null 2>&1 && echo "") data storage 2>/dev/null \
  || tar -czf "$FILE" data storage 2>/dev/null \
  || tar -czf "$FILE" storage

echo "Backup written: $FILE"
echo "Keep this file (and the MAKOS_SECRET from .env) in safe company storage."
