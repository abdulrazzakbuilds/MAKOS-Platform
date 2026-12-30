# Self-Hosting MAKOS

MAKOS is an on-premise product: inference, retrieval, orchestration, storage,
permissions and audit records run inside your deployment by default.

## Deployment profiles

### Profile A — Single server (pilot)

The compose package from the quick start: one container, embedded SQLite in a
persistent volume, your model provider configured in the product UI. Suitable
for teams up to ~50 people.

### Profile B — Single server + managed Postgres

For larger state and simpler operational backup, run the Postgres profile:

```bash
echo "MAKOS_POSTGRES_PASSWORD=$(openssl rand -hex 16)" >> .env
echo "DATABASE_URL=postgresql://makos:$(grep MAKOS_POSTGRES_PASSWORD .env | cut -d= -f2)@postgres:5432/makos" >> .env
docker compose --profile postgres up -d --wait
```

The entrypoint applies the schema on every start (idempotent).

### Profile C — Behind a reverse proxy (TLS)

The container listens on :3000. Terminate TLS at your own proxy or load
balancer; a minimal Caddy example ships in the repository (`Caddyfile`).
Nothing in MAKOS needs to be exposed except this one HTTP port.

## Network posture

- **Default: no outbound calls.** No company data leaves the deployment
  unless an administrator explicitly configures an external model provider.
- The container never dials a licensing server: the enterprise license is a
  signed document verified locally.
- To allow a specific on-prem model endpoint, configure it in the product UI
  (Models) or via `MAKOS_KEV_URL`; everything else stays denied.

## Data residency

| Path | Contents |
| --- | --- |
| `/app/data` (volume `makos-data`) | SQLite database (or Postgres when configured), secrets-vault key |
| `/app/storage` (volume `makos-storage`) | artifacts, compiled context, uploads |
| Provider databases | never copied into MAKOS — queried live, read-only, policy-gated |

## Hardening checklist

- [ ] `MAKOS_SECRET` set to a unique 32+ byte value (installer does this)
- [ ] TLS termination in front of the container
- [ ] `Organization → Security → Run boundary validation` reports PASS
- [ ] Least-privilege provider accounts (read-only database users)
- [ ] Backups scheduled (`scripts/backup.sh` via cron) and restore tested once
- [ ] Department managers review the exchange inbox policy for their teams

## Resource guidance

| Component | Baseline |
| --- | --- |
| App + embedded DB | 2 vCPU / 2 GB RAM |
| + Postgres profile | add ~1 GB RAM, ~5 GB storage |
| Local model runtime | sized by the model (see your inference server docs) |

The application tier and the model tier scale independently — point
`MAKOS_KEV_URL` at any OpenAI-compatible endpoint on your network.
