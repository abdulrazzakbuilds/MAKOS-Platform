# Troubleshooting

## The container will not start

```bash
docker compose logs makos | tail -50
```

| Symptom | Fix |
| --- | --- |
| `MAKOS_SECRET … required` | Copy `.env.example` → `.env` and set the secret (quick start step 2). |
| `prisma` schema push failed | Check `DATABASE_URL`, if using the Postgres profile, verify it is healthy (`docker compose ps`) and restart the app (`docker compose restart makos`) once reachable. |
| Port already in use | Change `MAKOS_PORT` in `.env`. |

## Health endpoint fails

```bash
curl -fsS http://localhost:3000/api/makos/system/health | head -c 400
```

A 200 with `"ok":true` means the kernel booted. If it hangs, the first boot
may still be compiling - give it a minute, then check the logs.

## A provider connection test fails

The provider adapters dial the target database directly from the MAKOS
container. From Docker Desktop the loopback of your host is usually
`host.docker.internal`, **not** `127.0.0.1`:

- host Postgres → host `host.docker.internal`, port 5432
- host MariaDB → host `host.docker.internal`, port 3306
- containerized DB → put both on the `makos` compose network and use the
  service name as host

Errors are honest: `ECONNREFUSED` = network/firewall, `access denied` =
credentials/privileges. The message shown in the UI is the driver's own.

## A user is denied an operation

Open **Organization → Security → Decision Log**. Every denial carries the
exact reason: missing policy rule, classification ceiling, cross-department
resource (needs a Department Exchange grant), or expired/revoked grant. The
**Access Control** tab's Policy Simulator reproduces any decision.

## Reset everything (destructive)

```bash
docker compose down -v        # removes volumes - all company data gone
docker compose up -d --wait
```
