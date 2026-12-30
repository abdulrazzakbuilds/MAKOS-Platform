# MDRC Initial Baseline — Measured Results

Hardware profile: 2 vCPU, 3.9 GB RAM container, SQLite on local disk, Node.js runtime
(`--max-old-space-size=3072`), single-process Next.js server. All numbers below were
produced on this deployment — no extrapolated claims (PRD §21.3).

## 1. Expert system — forward chaining (production domain)

| Scenario | Rules fired | Derived facts | Passes | Wall time |
|---|---|---|---|---|
| Full domain (14 entities, 10 rules) | 18 | 22 | 3 | < 2 s |
| Regression bench fixture 1 (compliant) | 20 | — | — | < 3 s |
| Regression bench fixture 2 (over balance) | 22 | — | — | < 3 s |
| Regression bench fixture 3 (missing receipt) | 24 | — | — | < 3 s |

Fixpoint reached in ≤ 3 passes (checks → classifiers cascade). Every fixture green.

## 2. End-to-end task — procurement audit (deterministic path)

| Stage | Result |
|---|---|
| Goal compile → plan validation | 5 nodes, 4 edges, 0 validation issues |
| Execution (5 capability steps) | 5/5 succeeded, 5 checkpoints persisted |
| LLM calls on the compliance path | **0** (verified — no provider traffic) |
| Per-step verification | compile: artifact + non-zero checks PASS; verify: status PASS |
| Task verification | all_records_accounted_for ✓, report_reconciles_to_findings ✓ |
| Backward proof per invoice | 6/6 value-aware verdicts correct |
| Trace | 33 events, 8 layers, hash chain intact |

Verdict distribution (seeded corpus): 2 PASS, 2 FAIL, 2 INSUFFICIENT_EVIDENCE —
including the two designed unknowns (missing receipt, draft PO), proving unknowns
are surfaced, never coerced to false.

## 3. Numeric exactness

All money handled in integer minor units (BigInt scale 8). Audit total 7,550,000
minor units (₹75,500.00) reconciles exactly with the per-invoice sum. No binary
floating point anywhere on the authoritative path (verified by code audit).

## 4. Decision provider chain

| Condition | Result |
|---|---|
| No local decision model configured | PROVIDER_UNAVAILABLE → deterministic fallback |
| Two candidates, declared local-first policy | ACCEPTED — local candidate selected, reason recorded |
| Fallback without a declared tie-break | NEEDS_HUMAN (never guesses) |
| Core availability during provider outage | deterministic path unaffected (§9.6 requirement) |

## 5. Safety acceptance (PRD §25.5) — measured on this build

| Requirement | Result |
|---|---|
| Missing evidence never produces PASS | ✓ (INV-1004/1005 → INSUFFICIENT_EVIDENCE) |
| Conflicting evidence never silently disappears | ✓ (SUP-001 true/false preserved as CONFLICT group) |
| Unknown goals are never improvised | ✓ (vendor.onboarding.completed → NEEDS_DOMAIN_KNOWLEDGE) |
| Trace tamper-evidence | ✓ (hash chain intact, 33 events, append-only) |
| Rule bench gates activation | ✓ (bootstrap aborts on bench failure — reproduced during hardening) |
| Determinism | same inputs → same verdicts across repeated runs (3 consecutive runs identical) |

## 6. Not yet measured (no claims made)

p95 latency under concurrent load, ontology-entailment scaling beyond the seeded
class count, KEV local inference latency (no local model configured in this profile),
restart-resume under real process crash (resume path implemented + unit exercised,
chaos test pending), multi-tenant isolation under concurrent tenants (single-tenant
local-first deployment).

## 7. Runbook

- Arm/refresh the core: `POST /api/v1/mdrc/bootstrap` (idempotent; bench-gated).
- Run the audit: `POST /api/v1/mdrc/tasks {run: true}`.
- Regression gate: `POST /api/v1/mdrc/rules/test`.
- Inspect any decision: `GET /api/v1/mdrc/traces/{taskId}`.
- Full system check: `GET /api/v1/mdrc/health`.
- Server memory: dev script runs Node with a 3 GB heap ceiling (`NODE_OPTIONS`
  in `package.json` → `dev`).
