#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# MAKOS installer (Linux/macOS) — canonical self-hosted setup.
#
#   curl -fsSL <repo>/scripts/install.sh | bash     (or run from the checkout)
#
# What it does:
#   1. verifies Docker + the compose plugin
#   2. copies .env.example → .env and generates a unique MAKOS_SECRET
#   3. starts MAKOS (docker compose up -d)
#   4. waits for the health endpoint and prints the first-run URL
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

GREEN='\033[0;32m'; RED='\033[0;31m'; BOLD='\033[1m'; RESET='\033[0m'
step() { printf "\n${BOLD}▸ %s${RESET}\n" "$1"; }
die()  { printf "${RED}✗ %s${RESET}\n" "$1" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || die "Docker is not installed. Install it first: https://docs.docker.com/get-docker/"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 (plugin) is required."
[ -f compose.yaml ] || die "Run this script from the MAKOS repository root (compose.yaml not found)."

step "Configuring environment"
if [ ! -f .env ]; then
  cp .env.example .env
  if command -v openssl >/dev/null 2>&1; then
    SECRET=$(openssl rand -hex 32)
  else
    SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  fi
  # shellcheck disable=SC2016
  awk -v s="$SECRET" '/^# MAKOS_SECRET=$|^MAKOS_SECRET=$/ { if (!done) { print "MAKOS_SECRET=" s; done=1 } else print; next } { print }' .env > .env.tmp && mv .env.tmp .env
  printf "  Generated a unique MAKOS_SECRET in .env\n"
else
  printf "  .env already exists — leaving it untouched.\n"
fi

step "Starting MAKOS"
docker compose up -d --wait || die "Compose failed to reach a healthy state. See: docker compose logs makos"

step "Verifying"
for i in $(seq 1 30); do
  if curl -fsS "http://localhost:${MAKOS_PORT:-3000}/api/makos/system/health" >/dev/null 2>&1; then
    printf "  ${GREEN}✓ MAKOS is healthy${RESET}\n"
    printf "\n${BOLD}MAKOS is running → http://localhost:%s${RESET}\n" "${MAKOS_PORT:-3000}"
    printf "First run: open ${BOLD}Organization → Company${RESET} to register your company,\n"
    printf "then connect your databases in ${BOLD}Organization → Data Providers${RESET}.\n"
    printf "\nUseful:\n  status:  docker compose ps\n  logs:    docker compose logs -f makos\n  stop:    docker compose down\n  backup:  scripts/backup.sh\n"
    exit 0
  fi
  sleep 2
done
die "The health endpoint did not answer in time. Check: docker compose logs makos"
