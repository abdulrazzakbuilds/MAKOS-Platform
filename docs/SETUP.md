# MAKOS - Setup Guide

> [!IMPORTANT]
> **Installation Notice:** Direct end-user installation for Windows is currently **on hold** while a standalone **Windows `.exe` package** is being prepared. The source code remains fully available below for developers, Linux/macOS users, and Docker deployments.

Everything needed to run MAKOS locally, connect it to company data, and put it into production.

## Contents

1. [Prerequisites](#1-prerequisites)
2. [Install](#2-install)
3. [Environment](#3-environment)
4. [Database](#4-database)
5. [Run](#5-run)
6. [First walk-through](#6-first-walk-through)
7. [Data providers](#7-data-providers)
8. [The KEV decision endpoint](#8-the-kev-decision-endpoint)
9. [Production build](#9-production-build)
10. [Docker](#10-docker)
11. [Troubleshooting](#11-troubleshooting)

---

## 1. Prerequisites

| Requirement | Version | Notes |
| --- | --- | --- |
| Node.js or Bun | Node ≥ 20 / Bun ≥ 1.1 | Bun recommended (lockfile included) |
| A terminal | - | macOS, Linux, or Windows/WSL |
| RAM | ≥ 4 GB free | The dev server runs with a 3 GB heap cap |

No external service is required for the base system. The database is SQLite (a single file) and every intelligent surface degrades to a deterministic path when no model key is configured.

## 2. Install

```bash
git clone https://github.com/abdulrazzakbuilds/MAKOS-Platform.git makos
cd makos
bun install        # or: npm install
```

## 3. Environment

```bash
cp .env.example .env
```

The defaults work out of the box. The interesting variables:

| Variable | Required | What it does |
| --- | --- | --- |
| `DATABASE_URL` | yes | Prisma store. Default: `file:./makos.db` (SQLite, created on first boot) |
| `Z_AI_API_KEY` | no | Z.ai GLM - the primary AI support through the model gateway |
| `MODEL_BASE_URL` / `MODEL_API_KEY` | no | Any OpenAI-compatible endpoint, including local models |
| `MAKOS_KEV_URL` / `MAKOS_KEV_MODEL` | no | The KEV decision-model endpoint for the Reasoning Core. When unset, the core runs its deterministic provider chain |

Never commit `.env` - it is already in `.gitignore`.

## 4. Database

```bash
bun run db:generate   # generate the Prisma client
bun run db:push       # create/sync the schema (SQLite file is created automatically)
```

On first boot the application seeds itself: the base workspace, the knowledge corpus, the reasoning-core domain, and - when you enter the demo - the demo organization.

## 5. Run

```bash
bun run dev
```

Open http://localhost:3000.

## 6. First walk-through

1. **`/` - the site page.** What MAKOS is, the intention, the vision, the problem it solves, the architecture in business language. One door forward.
2. **`/gateway` - the choice.**
   - **Option 1 - Clean, fresh setup.** The 8-step wizard: license → company → departments → people & roles → data providers → access & abstraction → communication → launch. Everything it does is real API work against the organization core.
   - **Option 2 - Enter the demo company.** MARZ Enterprises with real BPI 2019 procurement data. Pick a seat (Main Admin, Department Admin, Employee, System Admin, or the suspended account) - the console opens exactly as that person would see it. Switch seats anytime from the bar chip.
3. **`/os` - the console.** If you entered the demo, the seat gate opens first. Every entry is a seat: there is no "see everything" default.

### The working demo (Procurement Intelligence)

The demo run panel tracks four real actions:

1. Run the first investigation (Case Workspace → run the assessment)
2. Propose the follow-up action
3. Approve it from another seat (switch persona at the station - self-approval is blocked)
4. Send a message to the team

Completion is read from the live system - a case, a proposal, an executed action, a message. The Facilitator section resets the demo state to cold at any time.

## 7. Data providers

The company connects the databases it already runs on. Seven live drivers ship today:

- PostgreSQL · MySQL · MariaDB · MongoDB · Redis · DuckDB · SQLite

Connector packs (Django apps, REST, GraphQL, Kafka, S3/MinIO/GCS, Elasticsearch, OpenSearch, ClickHouse, Snowflake, BigQuery, Databricks, Cassandra, Neo4j, InfluxDB, and the vector stores Qdrant, Pinecone, Weaviate, Chroma, Milvus) follow the same adapter contract - see `src/lib/makos/org/providers/`.

All connections are **read-only by design**: statement allowlists, forced limits, sealed credentials (write-only after save). Connect them during setup (step 5) or later from the Organization surface.

## 8. The KEV decision endpoint

The Decision & Reasoning Core runs the KEV decision model as its base architecture. The provider chain is:

1. **KEV local endpoint** (if `MAKOS_KEV_URL` is set) - the decision model
2. **Deterministic core** - always available, no external calls, auditable

The chain is model-optional by design: the system never fails because a model is unreachable, and every decision records which provider made it. Inspect it live in the **Reasoning Core** surface (Knowledge cluster): Console, Knowledge, Rules, Decisions, Trace, Capabilities.

## 9. Production build

```bash
bun run build
bun run start
```

The build outputs a standalone server (`.next/standalone`) - copy it with `.next/static`, `public/`, and the database file, or use Docker.

## 10. Docker

```bash
docker compose up --build
```

`compose.yaml` builds the standalone image and mounts the persistent stores (`db/`, `storage/`, `data/`).

## 11. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Blank preview | The dev server died (memory pressure). Restart: `bun run dev`. The dev script caps the heap at 3 GB. |
| First page load is slow | Next.js compiles routes on first hit - give it up to 60 s, then it is instant. |
| `Error: @prisma/client did not initialize` | Run `bun run db:generate && bun run db:push`. |
| Answers say "the knowledge base does not contain this" | Correct behaviour - the system refuses rather than invent. Add documents in Knowledge. |
| The demo company is missing | The seed runs on first boot of the organization core, restart the dev server, then re-enter through the gateway. |
| I want the demo cold again | Procurement Intelligence → Facilitator → Reset. |
