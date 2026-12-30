# Upgrade & Rollback

## Upgrade

```bash
scripts/upgrade.sh                  # latest
scripts/upgrade.sh v0.14.0          # pin a version
```

What it does:

1. takes a backup first (`scripts/backup.sh`),
2. pulls the new image,
3. restarts with `--wait` (healthy state required),
4. the container entrypoint applies the Prisma schema - migrations are
   idempotent and backward-compatible during the transition.

Database schema changes ship with the image, no manual migration step exists.

## Rollback

```bash
docker compose down
docker tag ghcr.io/<owner>/makos:<previous-tag> ghcr.io/<owner>/makos:latest
docker compose up -d --wait
# if data must also roll back:
scripts/restore.sh backups/makos-backup-<timestamp>.tar.gz
```

Image tags are immutable: `v0.13.0` always refers to that exact build
(provenance recorded by the release workflow). The `stable` tag only moves
after a tagged release passes the gate.

## Compatibility policy

- Schema changes are additive within a major version.
- The `.mctx` context artifact is a versioned format, newer readers handle
  older artifacts, and the deep verifier reports format identity on every
  open.
