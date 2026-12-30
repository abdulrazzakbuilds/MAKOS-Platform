# ─────────────────────────────────────────────────────────────────────────────
# MAKOS — Multi-Agent Knowledge Operating System
# Production image: multi-stage build → lean non-root runner.
#
# Stage 1  deps      — install full dependencies (bun, lockfile-pinned)
# Stage 2  builder   — next build (standalone output)
# Stage 3  proddeps  — production-only node_modules for runtime externals
# Stage 4  runner    — node:22-slim, standalone server, /app/data volume
# ─────────────────────────────────────────────────────────────────────────────

FROM oven/bun:1.3-slim AS deps
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-setuptools make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1.3-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Build with SQLite default; a compose-provided Postgres URL works at runtime
# because Prisma resolves DATABASE_URL when the server starts.
RUN bunx --bun prisma generate && bun run build

# production-only dependency tree for runtime externals
# (duckdb, better-sqlite3, pg, mysql2, mongodb, ioredis are serverExternalPackages:
#  the standalone server loads them from node_modules at runtime)
FROM oven/bun:1.3-slim AS proddeps
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-setuptools make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_URL=file:/app/data/makos.db

# curl for the container healthcheck
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl openssl \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 1001 makos \
 && useradd --uid 1001 --gid makos --shell /bin/false --create-home makos

# standalone server (contains server.js + pruned runtime), then overlay the
# packages the server loads externally at runtime
COPY --from=builder --chown=makos:makos /app/.next/standalone ./
COPY --from=proddeps --chown=makos:makos /app/node_modules ./node_modules
COPY --from=builder --chown=makos:makos /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=makos:makos /app/public ./public
COPY --from=builder --chown=makos:makos /app/.next/static ./.next/static
COPY --from=builder --chown=makos:makos /app/prisma ./prisma

# runtime data volume: SQLite database, secrets vault key, storage
RUN mkdir -p /app/data /app/storage /app/db && chown -R makos:makos /app
VOLUME ["/app/data", "/app/storage"]

COPY --chown=makos:makos scripts/docker-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

USER makos
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=8s --start-period=40s --retries=5 \
  CMD curl -fsS http://127.0.0.1:3000/api/makos/system/health || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "server.js"]
