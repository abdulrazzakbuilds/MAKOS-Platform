# Backup & Restore

What each volume stores, how to back it up, and how to verify a restore.

## What is backed up

| Item | Location | In backup |
| --- | --- | --- |
| Database (company, people, policies, grants, exchange history, knowledge base, missions, decisions) | `makos-data` volume (`/app/data/makos.db`) or the Postgres volume | yes |
| Secrets vault key | `MAKOS_SECRET` env var **or** `data/.orgvault.key` | key file: yes · env var: keep it with the backup |
| Artifacts, compiled context, uploads | `makos-storage` volume (`/app/storage`) | yes |

> Provider credentials (database passwords) are sealed with the vault key.
> A backup without its `MAKOS_SECRET` still restores the data, but sealed
> credentials must be re-entered. Store the secret with the same care as the
> backup file itself.

## Back up

```bash
scripts/backup.sh            # writes ./backups/makos-backup-<timestamp>.tar.gz
```

Schedule it with cron, e.g. nightly at 02:00:

```
0 2 * * * cd /opt/makos && ./scripts/backup.sh >> backups/backup.log 2>&1
```

Postgres profile: additionally use `pg_dump`:

```bash
docker compose exec postgres pg_dump -U makos makos > backups/makos.sql
```

## Restore

```bash
docker compose down                 # stop writes first
scripts/restore.sh backups/makos-backup-<timestamp>.tar.gz
# → unpacks, starts the stack, waits for health
```

Postgres profile: `cat backups/makos.sql | docker compose exec -T postgres psql -U makos makos`

## Verify a restore (do this once, before you rely on backups)

1. `curl -fsS http://localhost:3000/api/makos/org/company` — company state present
2. Open **Organization → Org Chart** — departments and people intact
3. Open **Organization → Data Providers** — connections listed; run **test**
   on one (credentials re-seal automatically if the secret matches)
4. Run **Organization → Security → Run boundary validation** — must PASS
