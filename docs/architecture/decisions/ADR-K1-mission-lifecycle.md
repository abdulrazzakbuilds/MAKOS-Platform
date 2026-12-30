# ADR-K1 - Adopt the governed mission lifecycle as the Kernel control

Status: ACCEPTED (R1)

## Context
The vertical-slice reference proves the governed flow (intent → Task Contract
→ plan → approval → execution → verification → acceptance) is expressible in
code. The upstream desktop agent study independently validates plan→approve→
execute consent flows. MAKOS needs one architecture control that connects
every plane to accountable, evidenced outcomes.

## Decision
Implement the mission lifecycle natively in TypeScript (no upstream code):
14-state machine with CAS transitions, hash-sealed contracts, typed plan DAGs
with deterministic validation (capability existence, dependency closure,
cycles, risk ceilings), capability manifests bound to the existing governed
HUMAIN tool surface, parallel wave execution, and a four-kind evidence ledger
with independent verification and role-separated acceptance.

## Consequences
+ Every consequential objective is now governed, versioned and evidenced.
+ Capabilities compose across all planes with a single dispatch surface.
+ Planner is schema-grounded (dataset digest injected at plan time) to prevent
  blind-SQL node failures (observed and fixed in verification).
- Budgets are release-scoped (R1 ceiling: 12 nodes / 240s), mission scheduling,
  ecosystem lane and device runtime remain deferred (see ledger).
