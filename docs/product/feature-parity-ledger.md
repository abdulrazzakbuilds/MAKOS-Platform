# MAKOS Feature Parity Ledger — v1.0

One entry per discovered upstream feature plus every native MAKOS architecture
control. Full machine-readable ledger: `feature-parity-ledger.csv` (350 rows:
343 upstream features inventoried across the eight studied repositories +
7 native Kernel controls built and verified this round).

## Native MAKOS Kernel controls — PRODUCTISED

| ID | Control | Status | Proof |
|---|---|---|---|
| MK-001 | Governed mission lifecycle (Intent → Task Contract → Plan DAG → approval → execution → verification → acceptance) | PRODUCTISED | Diagnostics check 14; E2E mission run |
| MK-002 | Capability registry (9 manifests across 6 planes, governed tool surface) | PRODUCTISED | Plan compilation + execution |
| MK-003 | Demand graph (1st/2nd/3rd-order decomposition, status + confidence) | PRODUCTISED | Mission compile — 12-node graph |
| MK-004 | Evidence timeline (tool_call / artifact / verification / acceptance) | PRODUCTISED | 11 evidence records on E2E run |
| MK-005 | Super RAG retrieval orchestrator (route classification + evidence packs + grounded synthesis) | PRODUCTISED | Direct dispatch test |
| MK-006 | Role separation (creator cannot self-accept) | PRODUCTISED | API guard test |
| MK-007 | Parallel wave DAG execution | PRODUCTISED | n4+n5 concurrent in E2E run |

## Upstream dispositions (343 features inventoried)

| Disposition | Count | Meaning |
|---|---|---|
| ADAPT | 192 | Source logic retained conceptually; re-expressed under MAKOS contracts |
| ADOPT_PATTERN | 95 | Design/algorithm studied; reimplemented in TypeScript |
| DEFER | 30 | Recorded for a later product release |
| EXCLUDE | 25 | Not part of the product, with reason (licence, staleness, or fit) |
| INTEGRATE_RUNTIME | 1 | MCP ecosystem — to be integrated as a real runtime |

### Where the dispositions land in MAKOS

- **Mercury (data plane)** — read-only SQL guard, semantic layer, schema-linked
  planning, benchmark/evaluation harness concepts (from the governed data-agent study).
- **Venus / Super RAG (knowledge)** — workspace boundaries, chunk provenance,
  citation backfill, query refusal, watched-source freshness, evidence packs.
- **Agents (HUMAIN/ATLAS/NOVA)** — persistent loop, skills curation, subagent
  delegation, model routing, tool-loop guardrails, session search.
- **Missions (Kernel)** — plan→approve→execute consent flow, capability probes,
  manifest registries, allow/deny grants, execution receipts.
- **Kernel UI** — fenced-view dispatch, streaming SSE, status cards, chart|SQL|data
  tabs, optimistic message pairs, dashboard layouts.

Study reports per repository: `docs/archaeology/*.md` (8 repos). Inventory
sources: `docs/archaeology/inventory-*.csv`. Licensing notes are embedded in
each archaeology report; no upstream code is copied verbatim anywhere in MAKOS.
