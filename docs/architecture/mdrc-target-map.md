# MDRC Target Map — Module / Storage / API Blueprint (v1)

Implements the MDRC PRD v1.0. Adapted to the audited runtime (see current-system-map.md):
the PRD's Python/FastAPI suggestion is superseded by ADR-0002 — MAKOS is a single
TypeScript/Next.js runtime; MDRC is built inside it, logically modular, single-node-first.

## 1. Module structure (actual files, `src/lib/makos/mdrc/`)

```
mdrc/
├── kernel.ts        IDs (makos:// URIs), typed enums, hashes, snapshot tokens
├── intake.ts        Task Intake & Goal Compiler (request → MdrcTaskSpec)
├── ontology.ts      Domain registry, class/property metadata, validation, graph projections
├── facts.ts         Typed fact store: assert/derive/supersede/query, temporal + contradiction
├── evidence.ts      Evidence records, authority classes, validation status
├── rules/
│   ├── ast.ts       Restricted typed-expression AST + evaluator (no eval/exec)
│   ├── schema.ts    Rule schema (PRD §7.3) + compiler to AST + validation
│   ├── engine.ts    Forward chainer, agenda (priority → specificity → rule id)
│   ├── backward.ts  Backward goal prover with depth bounds, proof tree, missing-evidence list
│   ├── tms.ts       Truth maintenance: dependency tracking, retraction/staleness
│   └── bench.ts     Rule test bench: fixtures, expected verdicts, regression gate
├── reasoners/
│   ├── registry.ts  Reasoner portfolio + meta-reasoner (supports/estimateCost/execute/verify)
│   ├── numeric.ts   Exact decimal reasoner (integer minor units; never binary float)
│   ├── temporal.ts  Validity windows, policy version valid-at-date
│   └── graph.ts     Typed relation traversal (1-hop/bounded n-hop)
├── decisions/
│   ├── provider.ts  DecisionProvider protocol (choice/noul/score) + result statuses
│   ├── kev.ts       KevLocalProvider (OpenAI-compatible endpoint, optional) + fallback
│   └── calibration.ts Threshold/margin policy, abstention
├── planner/
│   ├── methods.ts   HTN task-method registry (typed, versioned)
│   ├── compile.ts   Goal → decomposition → typed task DAG (nodes/edges)
│   └── validate.ts  Cycle, capability-binding, precondition, policy checks
├── policy.ts        Policy gate: authority hierarchy, A0–A4 autonomy, risk classes
├── capabilities/
│   ├── registry.ts  Capability registry (typed contracts, permissions, health)
│   └── builtin.ts   Internal deterministic capabilities (collect/aggregate/evaluate/report)
├── execution/
│   ├── runtime.ts   Durable execution: step loop, idempotency keys, checkpoints, resume
│   ├── verify.ts    Verification engine: postcondition contracts, PASS/FAIL/INCONCLUSIVE
│   └── recovery.ts  Retry classification, compensation, replan-or-block
├── trace.ts         Append-only hash-chained event ledger
├── bridges/
│   ├── superrag.ts  Evidence pack → candidate facts (controlled normalization pipeline)
│   ├── hq.ts        Delegate-to-agent capability (scoped token, HqRun reference)
│   └── memory.ts    Verified conclusions → memory proposals (approval-gated)
├── bootstrap.ts     Seeded procurement domain (PRD §26): ontology, facts, rules, methods, caps
└── api.ts           The MDRC execution function: (Task, Snapshots, State) → (Result, State', Trace)
```

## 2. Storage (Prisma additions — reuse existing SQLite; no new database)

Reuse mapping (PRD §16.2 → actual): Tenant→`Workspace`; AgentResource→`HqEmployee`;
ModelProvider→`ModelConnection`; SkillPackage→`Skill`; Artifact→`Artifact`;
Approval→`MdrcTask.approvalsJson` + HQ approvals; EventRecord→`MdrcTraceEvent`.

New models: `MdrcDomain`, `MdrcOntologyClass`, `MdrcOntologyProperty`, `MdrcEntity`,
`MdrcFact`, `MdrcEvidence`, `MdrcRule`, `MdrcDerivation`, `MdrcInferenceRun`,
`MdrcTask`, `MdrcTaskMethod`, `MdrcPlan`, `MdrcExecution`, `MdrcExecutionStep`,
`MdrcCheckpoint`, `MdrcVerification`, `MdrcDecisionRequest`, `MdrcCapability`,
`MdrcPolicyRule`, `MdrcTraceEvent`.

Every row carries tenant/workspace scope. Knowledge objects are immutable per version;
updates supersede (append + supersededBy), never overwrite.

## 3. API surface (versioned, typed)

Exactly the PRD §17.1 set, under `/api/v1/mdrc/`:
tasks (create/get/plan/approve/cancel/resume), knowledge (facts/query/validate/
contradictions/resolve), rules (evaluate/compile/test), reason, decisions
(choice/noul/score), capabilities (resolve/invoke), verifications/run, traces/{id}, health.

## 4. Desk surface

New app id `reasoning` — "Reasoning Core" (cluster: know). Sub-surfaces per PRD §20.3:
Overview, Knowledge Explorer, Rule Studio, Planner, Executions, Decisions, Traces,
Verification — one product surface, same design system as the rest of the deck.
