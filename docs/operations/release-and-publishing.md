# Release & Publishing

## Channels

| Tag | Meaning |
| --- | --- |
| `vX.Y.Z` | Immutable versioned release (pushed to GHCR with provenance + SBOM) |
| `stable` | Last non-prerelease that passed the release gate |
| `latest` | Same as stable (convenience) |

## Releasing

```bash
git tag v0.13.0
git push origin v0.13.0
```

The `release` workflow then:

1. **Gate** - lockfile install, lint, build, the Organization Core engine
   suite, compose config validation. Any red blocks publication.
2. **Publish** - buildx build with provenance, push `v0.13.0`, mirror to
   `stable`/`latest`, generate an SPDX SBOM, and create the GitHub release
   with auto-generated notes.

The release report must state: repository URL, tag, workflow run, image
digest and release URL. Platform variants (e.g. ARM64) are published only
after successful build **and** runtime verification on that platform.

## What ships in the image

- The standalone Next.js server (built frontend + API)
- `node_modules` for runtime externals (duckdb, better-sqlite3, pg, mysql2,
  mongodb, ioredis) and the Prisma engines
- `prisma/` schema - the entrypoint applies it on every start
- `public/` + `.next/static` assets

What never ships: `.env`, volumes, databases, model weights, customer data
(enforced by `.dockerignore` and reviewed in the gate).

## Verifying a release image

```bash
docker build -t makos:verify .
cp .env.example .env && sed -i 's/^# MAKOS_SECRET=$/MAKOS_SECRET=verify/' .env
docker compose up -d --wait
curl -fsS http://localhost:3000/api/makos/system/health
npx tsx scripts/org-test.ts     # engine suite against the dev environment
```
