#!/usr/bin/env bash
# MAKOS upgrade - pull the latest image, restart, apply the schema.
#   scripts/upgrade.sh [image-tag]     (default: latest)
set -euo pipefail
TAG="${1:-latest}"
echo "Backing up first…"
"$(dirname "$0")/backup.sh" || true
echo "Pulling ghcr.io/marz-enterprises/makos:$TAG…"
docker compose pull makos || TAG_ARGS=(--build)
docker compose up -d --wait "${TAG_ARGS[@]:-}"
echo "Upgrade complete. Health: docker compose ps"
