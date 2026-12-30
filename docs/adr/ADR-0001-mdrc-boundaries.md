# ADR-0001 — MDRC boundary: decision authority inside MAKOS

Status: accepted. Context: PRD v1.0 §4–5.

## Decision
The MAKOS Decision & Reasoning Core (MDRC) is a logical core inside the existing
Next.js MAKOS runtime. It owns knowledge-based decision semantics, rule evaluation,
planning validation, capability authorization and verification. It does not replace:
Super RAG (evidence retrieval authority), AI HQ (organization/agent management),
Missions/Workflows (operator-facing objectives and cadence), Skills (capability
catalogue), Mars (computer operation), Mercury (data plane), or the memory subsystem.

## Consequences
- Single product runtime; MDRC is reached through `/api/v1/mdrc/*` and one desk surface.
- No dual writers: MDRC `MdrcTask`/`MdrcExecution` own compiled execution state;
  HQ owns organizational assignment; missions own operator objectives. Bridges are
  event/reference-based.
- MDRC failure must not take down the rest of MAKOS; every MDRC route degrades to a
  structured error, never an unhandled crash.

# ADR-0002 — TypeScript implementation of MDRC (supersedes PRD §22 Python note)

Status: accepted.

## Decision
MDRC is implemented in TypeScript inside the audited MAKOS runtime. The PRD's
"existing Python/FastAPI runtime" premise does not hold: Phase 0 archaeology found a
single TypeScript/Next.js application with a TypeScript Super RAG. Per PRD §3.7
(reuse, do not blindly merge) and ADR-007 of the PRD (single-node-first, keep V1 in
the current runtime), building a second Python process would duplicate the runtime,
the persistence stack and the deployment story.

## Consequences
- Rule engine, reasoners, planner and verification are implemented as bounded,
  typed TypeScript modules behind a stable Rule/Reasoner ABI so an external engine
  (CLIPS/Drools/CP-SAT) can replace them later without touching callers.
- Decimal money is computed in integer minor units with BigInt (never float),
  satisfying PRD §6.3.
- pySHACL/OWL-RL (Python) are not dependencies; ontology validation implements the
  PRD's bounded V1 profile (class/property/cardinality/domain/range/disjointness)
  directly, which the PRD permits ("implement a bounded and documented subset").

# ADR-0003 — Deterministic-first execution with explicit unknowns

Status: accepted. Context: PRD §1.2, §3.1, §3.5.

## Decision
Tasks match registered HTN methods and deterministic capabilities first. LLMs may
interpret language into candidate task specs, explain verified results, or draft
content — never decide truth, authorize actions, or mark completion. Missing
evidence yields INSUFFICIENT_EVIDENCE/UNKNOWN, never silent false. Contradictions
are preserved and surfaced, never dropped.

# ADR-0004 — Super RAG remains evidence retrieval authority

Status: accepted. Context: PRD §4.2, ADR-004 of the PRD.

## Decision
MDRC calls the existing `superRagAnswer` pipeline for evidence and converts
retrieved evidence into typed facts only through `bridges/superrag.ts`:
permission check → source-version/temporal check → ontology mapping → shape
validation → conflict detection → assert or queue as candidate. No second
retrieval stack, no re-indexing of Super RAG corpora.

# ADR-0005 — KEV is an optional replaceable decision provider

Status: accepted. Context: PRD §9.

## Decision
`DecisionProvider` protocol with `choice`/`noul`/`score`. `KevLocalProvider` calls a
configurable OpenAI-compatible local endpoint (`MAKOS_KEV_URL`); when unset or
unavailable it returns PROVIDER_UNAVAILABLE and the caller falls back to
`DeterministicDecisionFallback` (declared rule-based tie-breaks or NEEDS_HUMAN).
Hard policy filtering happens before any provider call; a provider result can
never authorize, only rank/filter pre-eligible candidates. No KEV outage can
disable deterministic operation.

# ADR-0006 — Capabilities are typed contracts with permission, risk, verification

Status: accepted. Context: PRD §10.5, §12, §13.

## Decision
Every capability declares inputs, outputs, preconditions, postconditions,
permissions, risk class (READ_ONLY…PRIVILEGED), side-effect flag and verification
rules. Side-effecting invocations require idempotency keys (taskId+node+attempt).
High-impact classes require approval regardless of model confidence.

# ADR-0007 — Trace ledger is append-only and hash-chained

Status: accepted. Context: PRD §16.5, §20.1.

## Decision
`MdrcTraceEvent` rows are immutable. Each event carries payloadHash
(sha256) and prevEventHash forming a chain per task; corrections are new events.
The trace records the full path: intake → knowledge → rules → planner → policy →
execution → verification → decision.
