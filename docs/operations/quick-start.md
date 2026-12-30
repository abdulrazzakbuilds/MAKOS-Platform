# MAKOS Quick Start

Get MAKOS running on a clean machine in about five minutes.

## Prerequisites

- Docker with the Compose v2 plugin ([install](https://docs.docker.com/get-docker/))
- ~2 GB RAM for the application (a local model provider may want more)

## Install

```bash
# 1 — get the package
git clone https://github.com/marz-enterprises/makos.git
cd makos

# 2 — one-command install (generates your unique secret, starts the stack)
curl -fsSL scripts/install.sh | bash          # Linux / macOS
pwsh scripts/install.ps1                       # Windows
```

The installer:

1. verifies Docker,
2. copies `.env.example` to `.env` and generates a unique `MAKOS_SECRET`,
3. starts the stack and waits until the health endpoint answers.

Manual equivalent:

```bash
cp .env.example .env
# edit .env — set MAKOS_SECRET to a long random string (openssl rand -hex 32)
docker compose up -d --wait
```

## First run

1. Open **http://localhost:3000**.
2. Open the **Organization** app (rail → Organization).
3. **Company** tab — your deployment is pre-registered as a company; update
   the name, legal entity and industry to match your organization.
4. **Org Chart** tab — create your departments and onboard people with their
   roles (Company Administrator, Department Manager, Employee…).
5. **Data Providers** tab — connect the databases your company already runs
   on (PostgreSQL, MySQL/MariaDB, MongoDB, Redis, DuckDB, SQLite). Credentials
   are sealed at rest; queries are read-only and policy-gated.
6. **Security** tab — run the boundary validation. It must report **PASS**
   before you roll out to employees.

## Verify persistence

```bash
docker compose restart makos
docker compose up -d --wait
curl -fsS http://localhost:3000/api/makos/system/health
```

Company, departments, people, policies and provider connections survive the
restart (they live in the `makos-data` volume).

## Daily operations

| Task | Command |
| --- | --- |
| Status | `docker compose ps` |
| Logs | `docker compose logs -f makos` |
| Stop | `docker compose down` |
| Backup | `scripts/backup.sh` |
| Restore | `scripts/restore.sh backups/<file>` |
| Upgrade | `scripts/upgrade.sh` |

## Where to go next

- [Self-hosting guide](self-hosting.md) — deployment topologies and hardening
- [Configuration reference](configuration-reference.md) — every environment variable
- [Backup & restore](backup-restore.md) — what each volume stores
- [Troubleshooting](troubleshooting.md)
