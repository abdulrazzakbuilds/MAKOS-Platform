<div align="center">

<img src="public/makos-emblem.svg" alt="MAKOS" width="120" />

# MAKOS

[![CI](https://github.com/abdulrazzakbuilds/MAKOS-Platform/actions/workflows/ci.yml/badge.svg)](https://github.com/abdulrazzakbuilds/MAKOS-Platform/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![Version](https://img.shields.io/badge/version-v0.19.0-teal.svg)](VERSION)

**Multi Agent Knowledge Operating System**

The operating system for the AI workforce - and the humans who direct it.

Local-first · On-premise capable · Every answer grounded · Every action auditable

> [!IMPORTANT]
> **Installation On Hold - Windows `.exe` Release Coming Soon**
>
> Public end-user installation instructions for `MAKOS-Platform` are currently **on hold** while we package a standalone **Windows `.exe` desktop version**. All source code is preserved in this repository, and the `dev` / `build` / `start` scripts have been updated for cross-platform Windows/Linux/macOS compatibility via `scripts/run.mjs`. Developers and Docker users can still run from source using the [Setup](#setup) section below.

> **MAKOS Final-Year Major Project** (MGIT - Mahatma Gandhi Institute of Science and Technology).  
> Companion repositories in the MAKOS ecosystem:
> - **[`MAKOS`](https://github.com/abdulrazzakbuilds/MAKOS)** - the `.mctx` file extension, compiler & token-budgeted context engine (`v0.1.1`)
> - **[`MAKOS-Super-RAG`](https://github.com/abdulrazzakbuilds/MAKOS-Super-RAG)** - coordinated hybrid retrieval, Spider acquisition, hash versioning & standalone `octopusx` adapter

[What it is](#what-makos-is) · [The demo](#the-demo) · [Setup](#setup) · [Architecture](#architecture) · [Roles & access](#roles--access)

</div>

---

## What MAKOS is

Every previous operating system allocated computing resources for a human at a screen. **MAKOS allocates work** - questions, missions, documents, pipelines - across a mesh of AI agents, with humans directing, reviewing and deciding. The machine it operates is the workforce itself. The operator is your business.

Where a computer OS had processes and files, MAKOS has **agents** and a **knowledge base**. The mapping is exact:

| Computer OS | MAKOS equivalent | Surface |
| --- | --- | --- |
| Shell / terminal | The Command Center - natural language is the command line | Command Center |
| Processes | Agents - the workforce, on call | Agents |
| Scheduler / jobs | Missions - governed objectives with progress | Missions |
| Services / daemons | Actions, Workflows, Skills - automation and capability | Work cluster |
| Driver layer | Models - Z.ai GLM through the model gateway, or local models | Models |
| System monitor | System - health, usage, governance | System |

### The kernel

Under the deck, six planes do the work - and they work as **one base architecture**: the company's knowledge map and its expert rules (**KRR - knowledge representation and reasoning**) resolve through the **KEV decision model** at the center of every operation. Retrieval (Super RAG), document context (MCTX) and the data pipelines run **simultaneously** on that same base - never as separate engines. Business roles meet the result: a verified answer, every claim traceable. Administrators can step behind it into the **Decision & Reasoning Core (MDRC)**: typed facts with truth status, the expert rule system, the KEV decision provider chain, and a hash-chained decision ledger. The knowledge base is the root filesystem: the OS runs on top of it, and every outcome is auditable inside it.

### Unification, not tabs

Data intelligence, grounded knowledge, the agent workforce and governed automation are **one system** - one database, one runtime, one event bus. Analyses flow into knowledge automatically, knowledge answers are enriched with live data, reports are saved to the file workspace, files can be promoted into queryable data sources, and every capability is exposed to the agents as a governed tool. There are no separate intelligence modules bolted together: **everything connects to the base.**

## The demo

The gateway offers two ways in:

1. **Clean, fresh setup** - provision a real organization end to end: licensing, the company, departments, every person and role, then the data and the rules. Eight guided steps, 24+ data providers (PostgreSQL, MySQL, MariaDB, MongoDB, Redis, DuckDB, SQLite live, Django, REST, Kafka, S3, ClickHouse, Snowflake, vector stores and more through connector packs).
2. **The demo company** - MARZ Enterprises, a fully provisioned organization on real BPI 2019 purchasing data: departments, people, channels, cases and approvals. Pick a seat and the system opens exactly as that person would see it. **No two seats see the same MAKOS.**

The demonstration is a **working company, not a showcase**: there is no separate demo product. The procurement workload arrives as **the employees' work** - in My Work (assigned tasks, approvals, open investigations) and Communication (the department channels it runs through). The operator enters as Priya Nair, Procurement Analyst, and personally takes a flagged purchase from cold start to verified action: runs the assessment, watches the reasoning core work over the evidence, proposes the follow-up, switches seat to Daniel Okafor (Finance Approver) to approve under separation of duties, and tells the department. The run panel reads completion from the live system - nothing is pre-played.

## Roles & access

One deployment, many different systems. What each operator sees is decided by the seat they hold:

| Role | Sees | Boundary |
| --- | --- | --- |
| **Main Admin** | All 18 surfaces, every department, every administrator, the full intelligence architecture | Sees and controls everything, including the Department Admins |
| **Department Admin** | 15 surfaces - the department's working surface plus the intelligence that governs it | No Models, no Role Experience, no System console |
| **Employee** | 7 surfaces - the working day itself | My Work, Communication, Command, Knowledge, Missions, Agents, Actions only. No engineering: the reasoning core, the context engine and the data studio are simply not there |

The unified intelligence (Knowledge, Reasoning Core, Context, Data) is governed as **one base architecture**: an employee meets it as the grounded answers they receive, a Department Admin can open the reasoning that drives their department, the Main Admin sees and governs the whole machine.

The abstraction also runs **inside** each surface: engineering panels (retrieval tuning, the SQL console, the schema browser, source crawling, memory governance) are administrator surfaces. Business roles see the business product - a plain-language question box, a grounded answer, a chart, a citation list.

Access control is enforced server-side by an 8-layer policy engine with a full decision trace and reason codes - hiding buttons is the first wall, the server is the second. Department channels stay private to their departments, cross-department communication runs through a governed exchange with masked fields and expiry.

## Architecture

```
                    ┌─────────────────────────────┐
                    │   The Deck - the human       │
                    │   surface (18 surfaces)     │
                    └──────────┬──────────────────┘
              ┌────────────────┴───────────────┐
      HUMAIN - the shell          MDRC - the Decision & Reasoning
      (natural-language            Core on the KEV decision model
      command line)                (facts · rules · verified decisions)
              └────────────────┬───────────────┘
   ┌──────┬──────────┬─────────┴────────┬──────────┬──────┬─────────┐
   WORK   DATA       KNOWLEDGE           ACTION     AGENTS  RUNTIME   MDRC
 (My Work, (sources,  (documents,         (files,     (mesh,  (Z.ai    (KEV
  Comms -  governed   Super RAG,          generation, personas, GLM or  decision
  the day)  queries)   citations)         browser)   delegation) local)  model)
   └──────┴──────────┴─────────┬────────┴──────────┴──────┴─────────┘
                    ┌─────────┴──────────────────┐
                    │  The Knowledge Base -      │
                    │  the substrate (grounded,  │
                    │  versioned, auditable)     │
                    └────────────────────────────┘
```

**Stack:** Next.js (App Router) · TypeScript · Tailwind CSS · framer-motion · Prisma · SQLite (local-first, PostgreSQL-ready) · Z.ai GLM as the primary AI support with local models alongside.

**Key subsystems:**

- **MDRC - Decision & Reasoning Core.** Typed facts with truth status, an expert rule system with a regression bench, the KEV decision provider chain (model-optional - deterministic by default), and a hash-chained decision ledger. Exposed at `/api/v1/mdrc/*`.
- **Super RAG.** Five retrieval lanes (key map, keyword+vector, SQL, graph, spider crawl) fused and reranked, a citation verifier, and approval-gated memory.
- **The policy engine.** Eight decision layers (principal, classification ceiling, delegation, department boundary, deny scan, role baseline, resource grants, decision & audit) with reason codes on every exit path.
- **The enterprise engine.** The company workload on real BPI 2019 event-log data: a deterministic audit pipeline (R1–R10 rules with proof chains), result caching with dependency invalidation (CCL), governed sandbox actions with postcondition verification, and a hash-chained audit trail - delivered as the employees' work through My Work and Communication.
- **One company, one people list.** The organization core (identity, roles, departments) and the workload engine (capabilities, approvals, casework) describe the same company - joined by the seat bridge (`src/lib/makos/enterprise/persona-bridge.ts`). Switch the seat once at the system bar and every surface follows.

## Setup

### Quick start (local)

```bash
# 0. clone
git clone https://github.com/abdulrazzakbuilds/MAKOS-Platform.git
cd MAKOS-Platform

# 1. install dependencies
bun install          # or: npm install

# 2. configure the environment
cp .env.example .env # defaults work out of the box (SQLite)

# 3. create the database
bun run db:push      # or: npm run db:push

# 4. run
bun run dev          # or: npm run dev
```

Open [http://localhost:3000](http://localhost:3000):

- `/` - the MAKOS site page (what it is, the intention, the vision, the architecture)
- `/gateway` - choose: clean fresh setup or the demo company
- `/setup` - the 8-step provisioning wizard
- `/os` - the console itself

On first boot the system seeds itself: the demo organization, the knowledge corpus, and the deterministic reasoning core. Model keys are optional - every intelligent surface degrades to a deterministic path rather than failing.

### Full setup guide

See [`docs/SETUP.md`](docs/SETUP.md) for prerequisites, the environment reference, provider connections, the KEV endpoint, production builds and Docker.

### Docker

```bash
docker compose up --build
```

## Project layout

```
prisma/                  database schema (the whole system in one schema)
src/app/                 routes: /, /gateway, /setup, /os, /api
src/components/makos/    the deck: shell, charts, enterprise, gateway, os
src/lib/makos/           the engine: kernel, planes, mdrc, org, enterprise
docs/                    setup and architecture documents
```

## Status

v0.19 - one company, one base: the unified intelligence architecture (the KRR knowledge map and expert rules resolving through the KEV decision model at the center), the intelligence hidden behind the business view for every role that does not govern it, the procurement workload delivered as the employees' work through My Work and Communication, and the admin Company Desk. See [`CHANGELOG.md`](CHANGELOG.md) and [`VISION.md`](VISION.md).

## License

MIT - see [`LICENSE`](LICENSE). (Replace with your own license before distribution if needed.)
