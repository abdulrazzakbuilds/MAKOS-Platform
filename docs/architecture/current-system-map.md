# MAKOS Current System Map - MDRC Phase 0 Archaeology

Baseline audited on the live repository (Next.js dev runtime, port 3000) before any MDRC code changes.
Source of truth: actual file tree + running process, not prior documents.

## 1. Runtime and application shell

| Element | Actual state |
|---|---|
| Application | Next.js 15 (App Router) + TypeScript + Tailwind v4, single process (`next dev -p 3000`) |
| Persistence | Prisma 6 over SQLite (`db/custom.db`), singleton client in `src/lib/db.ts` |
| Frontend | One desk shell: `src/components/makos/makos-app.tsx` view switch + `os/app-registry.tsx` (11 surfaces) + `shell/` (HomeDeck, CommandRail, SystemBar, ThemeStudio) |
| Versioning | `theme.ts` carries `KERNEL_VERSION = 'MAKOS v0.10.0'` / `UNIFIED DECK`, `core/kernel.ts` still says `0.8.0` (must be synced at this release) |
| MCP | `core/mcp-host.ts` exists and hosts tools |
| Server memory | Node default heap 2.16 GB on a 3.9 GB host → bumped via `NODE_OPTIONS=--max-old-space-size=3072` in the dev script (this release) |

## 2. Existing subsystems MDRC must NOT duplicate

| Subsystem | Location | Owns |
|---|---|---|
| Super RAG (Venus) | `src/lib/makos/venus/` - `superrag.ts` (RRF fusion, `superRagAnswer`), `spider.ts`, `hashmap.ts`, `keymap.ts`, `graph.ts`, `octopus.ts`, `memory-service.ts`, `superrag-bootstrap.ts` | Evidence retrieval, 5-lane retrieval, fusion, evidence packs (`EvidencePack { question, routes, items[], ... }`), hash identity/versioning, memory proposals |
| AI HQ (organization) | `src/lib/makos/hq/` + `api/makos/hq/*` | Employees (agent resources), goals, tasks, runs, connections (22 providers), agent library, 18 governed tools |
| Missions / Workflows | `src/lib/makos/mission/`, `api/makos/missions`, `api/makos/workflows` | Objective tracking, DAG automation with scheduler + real agent dispatch |
| Skills / Tools | `api/makos/skills`, `hq/tools.ts`, `Skill`, `Tool` models | Capability catalogue (curated, versioned) |
| Data plane | `mercury/` + `api/makos/data/*` | SQL query engine, datasets, charts |
| Computer operators | `mars/browser-operator.ts`, `mars/computer-operator.ts` | Browser + desktop operation |
| Memory / audit | `MemoryEntry`, `AuditLog`, `MemoryProposal`, core `memory.ts`, `events.ts` | Persistent memory, audit ledger, approval-gated learning |
| Models | `ModelConnection`, `ModelEndpoint`, `core/llm*.ts`, `hq/adapters.ts`, `hq/providers.ts` | Local + API model lanes, probe/dispatch |

## 3. Existing state machines MDRC must integrate with (no dual writers)

- `HqTask` (+`fromStep`, `stateJson`, `resumeCount`, `interrupted`) - long-task memory core with checkpoints and precise resume. MDRC execution records reference this machinery rather than re-implementing it where practical.
- `WorkflowRun` / scheduler - cadence automation. MDRC tasks are triggered by goal, not by cron, no ownership overlap.
- `MakosMission`/`MissionNode` - operator-facing objectives. MDRC `MdrcTask` is the reasoning/execution layer beneath: a mission may reference an MDRC task trace ID, MDRC never writes mission state.

## 4. Prisma models today (969-line schema)

62 models. Relevant for reuse-mapping: `Workspace` (tenant), `HqEmployee` (agent resources), `ModelConnection` (providers), `Skill`/`Tool` (capabilities), `Artifact` (outputs), `AuditLog` (events), `MemoryEntry`/`MemoryProposal` (learning), `KnowledgeDoc`/`KeyMapEntry`/`KnowledgeEdge`/`SpiderSource` (Super RAG).

## 5. Gaps confirmed by audit (MDRC must build)

1. No ontology/domain registry, no typed fact store with truth status, valid/transaction time, provenance.
2. No rule engine: no restricted-AST rule language, no forward/backward chaining, no agenda, no truth maintenance, no proof traces.
3. No reasoner portfolio / meta-reasoner, numeric policy math is ad hoc and floating point.
4. No goal compiler / HTN planner / plan validation, workflows are hand-authored DAGs, not decomposed from goals with precondition checks.
5. No policy gate with autonomy levels (A0–A4) and risk classes, no decision-provider contract (KEV).
6. No verification engine (postcondition contracts) - "agent said done" is currently the completion signal.
7. No append-only, hash-chained decision trace ledger spanning intake → verification.
8. No MDRC API (`/api/v1/mdrc/*`) and no Reasoning Core surface in the desk.

## 6. Integration map (target)

```
UI (Reasoning Core surface) → /api/v1/mdrc/* → intake.ts → KRR (facts/ontology/rules)
  → planner (HTN methods) → policy gate → capability registry (bridges to HQ agents,
  Super RAG, data plane, internal caps) → execution runtime (durable steps, checkpoints)
  → verification → trace ledger (MdrcTraceEvent) → HQ/memory bridges (read-only or via events)
```

Super RAG remains the sole evidence retrieval authority (ADR-004). MDRC converts evidence
packs into typed candidate facts only through the controlled normalization in
`bridges/superrag.ts` (permission check → version/temporal check → ontology mapping →
shape validation → conflict detection → assert or queue).
