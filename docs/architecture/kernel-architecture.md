# MAKOS Kernel Architecture — R1 implementation map

Logical six-plane model mapped onto the shipped implementation:

| Plane (logical) | Implementation (this build) |
|---|---|
| A — Experience & Access | Kernel shell (src/app/page.tsx): HUMAIN console, Mission Control, Data Studio, Knowledge, Agents, Viz, Action Deck, Observatory, Diagnostics |
| B — Kernel, Control & Governance | Mission lifecycle (src/lib/makos/mission/): Task Contract, Plan DAG, capability registry, guarded state machine, role separation, grants via risk ceilings |
| C — Knowledge & System Intelligence | Venus (chunker/indexer/retrieval + superrag.ts orchestrator: exact, keyword, structured, lineage, spider lanes; evidence packs) |
| D — Execution & Runtime | HUMAIN tool belt (src/lib/humain/) as the single dispatch surface; mission executor fans waves in parallel; ATLAS/NOVA specialist runtimes; Mars actions |
| E — Evidence, Trust & Quality | Mission evidence timeline (tool_call / artifact / verification / acceptance), independent verification lane, diagnostics harness (14 checks) |
| F — Ecosystem & Economic | DEFERRED (tracked in ledger) — demand graph provides the intelligence base |

## Governed flow (the architecture control taken from the vertical-slice reference)
Intent → Task Contract (versioned, SHA-256 sealed) → demand graph snapshot →
typed Plan DAG (validated: capability existence, dependency closure, cycle
check, risk ceiling) → reviewer approval bound to plan hash → scheduled →
parallel-wave execution through capability manifests bound to the governed
tool surface → deterministic verification → separate human acceptance.
State machine: 14 states, allowed-edge table, optimistic CAS on stateVersion.

## Canonical records
MakosMission (contract + hash + demand + plan) · MissionNode (typed DAG node) ·
MissionEvidence (four kinds) — plus the pre-existing plane records (sources,
docs, chunks, runs, steps, tasks, sessions, memories, skills).

## Super RAG ownership
Route classification (planRoutes) → lane execution (keyword hybrid via Venus,
structured via Mercury read-only SQL, lineage via registry) → evidence pack
(provenance + freshness) → Octopus X seam (model gateway) for grounded
synthesis. Spider = Mars web-research capability, dispatched explicitly.

## Archaeology sources
docs/archaeology/ (8 repository study reports) · docs/product/feature-parity-ledger.csv
