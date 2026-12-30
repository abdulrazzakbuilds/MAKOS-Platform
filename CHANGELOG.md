# Changelog

## v0.19.0 — ONE COMPANY, ONE BASE

The unification release. The intelligence modules stop being separate
products and become one base architecture; the demo stops being a section
and becomes the employees' work.

### One company, one people list

- The demonstration company is **MARZ Enterprises everywhere** — the
  organization core (identity, roles, departments) and the workload
  engine (capabilities, approvals, casework) describe the same company.
  The old split identity (two companies, two persona sets) is gone.
- **The seat bridge** (`persona-bridge.ts`): one seat switched at the
  system bar carries the same person into every surface — My Work,
  Communication, the case workspace, the approvals, the Company Desk.
  The second persona station inside the demo view is removed.
- The organization seeds the working departments and the working people:
  finance, receiving, supplier management, risk and compliance, the
  executive office and IT — with the analysts, approvers and leads who
  hold the workload.

### The unified intelligence

- **The base architecture, stated once**: the company's knowledge map and
  its expert rules (KRR) resolve through the **KEV decision model at the
  center** of every operation, with grounded retrieval, document context
  (MCTX) and the data pipelines running simultaneously on the same base.
- The Knowledge surface carries the unified intelligence band — business
  language, the KEV model centered, the simultaneous base beneath, and an
  administrator-only door into the full architecture view.
- **Employees do not meet engineering at all**: the Reasoning Core, the
  Context Engine and the Data Studio are simply not in an employee's
  world. They meet the intelligence as the grounded answers they receive.

### The work surfaces

- **My Work** (new surface) — the working day: assigned tasks with live
  actions, the approval queue for authorised approvers, and the open
  investigations with the assessment, proposal, approval and verified
  execution.
- **Communication** (new surface) — the department channels the work runs
  through: membership enforced server-side, cross-department exchange
  governed, every message carrying its origin.
- **The Company Desk** (new, administrators) — the company view:
  departments and live workload, the real purchase-to-pay data, the trace
  and audit trail, and the laboratory (reset, scenarios, security
  challenges) for the Main Admin.
- **Procurement Intelligence is removed as a product surface.** The
  workload is no longer a separate section — it arrives as the employees'
  work, which the operator personally performs and tests.

### The working demo

- The guided run lives on the Overview in demo mode and walks the
  operator through the company as its people: enter as Priya Nair
  (Procurement Analyst), run the first investigation, propose the action,
  switch seat to Daniel Okafor (Finance Approver) for the separated
  approval, and tell the department in Communication.
- Completion is read from the live system: a case, a proposal, an
  executed action, a message. Nothing is pre-played.

---

## v0.18.0 — THE FRONT PAGE, THE HONEST DEMO, AND THE BUSINESS ABSTRACTION

The landing identity, the operator-driven working demo, within-section
abstraction, and the business-language pass.

### The front page

- **The floating emblem** — a large animated MAKOS mark at the top of the
  hero: slow vertical drift, a breathing halo, two counter-rotating orbit
  rings with travelling satellites. Reduced motion → a calm static emblem.
- **The full name** — the MAKOS gradient wordmark with "MULTI AGENT
  KNOWLEDGE OPERATING SYSTEM" spelled out beneath it.
- The ancestor-lineage section is replaced by **"One system, fully
  unified"** — four native capability pillars in business language.

### The abstraction, made honest

- **"Skip the seat" removed** — every demo entry is a seat. A stale session
  without an acting persona re-opens the gate. The seat switcher lost its
  "default administrator" escape hatch.
- **Within-section abstraction** — engineering panels are administrator
  surfaces: Knowledge tuning/playground/inspector, Super RAG lanes and
  source crawling, and the Data Studio SQL console/schema/history render
  for admins only. Business roles see the business product: a
  plain-language question, a grounded answer, a chart, a citation list.
- **Repository and product references removed everywhere** — every surface
  subtitle rewritten in business language; comments and docs cleaned.

### The KEV decision model, at the center

- Knowledge carries an always-visible band: documents → grounded retrieval
  → **KEV decision model** → verified answer, with the Reasoning Core
  named as the center of every answer.
- The Reasoning Core header states the base architecture with a live
  decision-core chip (KEV model online / KEV deterministic core).

### The working demo

- **The run panel** (Procurement Intelligence): four real steps — run the
  first investigation, propose the follow-up action, approve it from
  another seat, send a message to the team — with **completion read from
  the live system**. Nothing is pre-played; the operator drives it, and
  the platform confirms each step on its own.

### Packaging

- `README.md` (the full product story), `docs/SETUP.md` (environment,
  providers, the KEV endpoint, production, Docker, troubleshooting),
  `LICENSE`, `.env.example`, a cleaned `.gitignore`, and dev/start
  scripts that no longer log into the watched tree.

---

## v0.14.0 — DAYLIGHT DECK: theme correctness, readable-by-default design

The deck was near-black by default and parts of it were literally
unreadable (dark ink on dark panels). This release makes Daylight the
default, fixes every hardcoded dark surface, and gives the shell a
premium polish pass — verified surface-by-surface in both themes.

### Theme architecture (root-cause fixes)

- **Dark-class sync** — `<html>` now always carries `data-makos-theme`
  plus a matching `.dark` class. Previously the console token set
  (`text-foreground`, cards, borders) stayed in light-ink mode while
  the deck canvas was near-black — the root cause of unreadable thread
  titles and low-contrast text across internal sections.
- **Daylight is the default** — fresh visitors get the bright,
  business-legible build; Deep Space remains one click away in the
  Theme Studio and preferences persist across reloads (no-flash boot
  script in layout).
- **Semantic surface tokens** — `--mk-input`, `--mk-input-soft`,
  `--mk-sunken`, `--mk-raised`, `--mk-overlay`, `--mk-ink-soft` added
  to the deck engine; **138 hardcoded dark oklch/hex surfaces across
  22 component files** replaced with tokens, so the whole deck flips
  between themes (this is why color changes previously "did not take
  effect" on internal sections).
- **Theme-aware hero band** — the AI HQ banner gradient (`mk-hero-band`)
  now reads as a soft white band in Daylight and keeps the observatory
  gradient in Deep Space.

### Readability & contrast fixes

- Command Center: thread search input, rename input, model selector and
  composer are theme-aware in both builds (dark-on-dark fixed).
- Accent buttons (`Ask`, `Run pipeline`, `Hire`) carry theme-correct
  text: white on dark accent in Daylight, ink on light accent at night.
- Rail count badges, SystemLine status dots, HQ stat values and the
  Home stat accents tuned for both builds (4.5:1+ body contrast).

### Premium polish (the designer pass)

- Home: count-up stat animations, focus glow on the ask bar, tactile
  quick-action chips, elevated AI HQ promo card with gradient ring.
- CommandRail: active-state weight, icon micro-scale on hover, gradient
  group headers. SystemBar: CTA micro-lift. SystemLine: theme-aware dots.
- Business-clear surface taglines (Missions, Actions, Knowledge,
  Context Engine) rewritten for non-technical operators.
- Charts verified theme-aware (remapped zinc/ink scales) with draw-in
  animations intact.

### Verified (measured, on this build)

- 30-surface automated tour (15 surfaces x 2 themes) — pixel scan: 0
  dark-area anomalies in Daylight, 0 light-area anomalies in Deep Space.
- VLM design audit: Home, Command Center, AI HQ, Knowledge, Data
  Studio, Organization, System, rail close-ups, mobile — all PASS in
  both themes.
- Live theme switching: attribute + `.dark` class sync confirmed
  instantly, zero console errors after reload.

# Changelog

## v0.13.0 — ORGANIZATION CORE

The company, its people and its boundaries: access control, departments,
cross-department collaboration and the organization's own databases —
delivered end-to-end with the first installable product package.

### Access Control & Organization (Identity and Governance Plane)

- **Company Core** — company registration (legal entity, deployment identity,
  enterprise license, seats), a 7-step onboarding wizard with real actions,
  starter structure (Procurement, Technical, Sales, HR) and people seeded
  idempotently on first boot.
- **Policy Decision Engine** — one engine decides every protected operation:
  RBAC (8 platform roles materialized as baseline rules) + ABAC (subject
  matchers, classification ceilings, time/network/purpose conditions) +
  resource-level grants + delegated agent authority. Deny dominates,
  unknown/suspended subjects fail closed, cross-department access requires an
  explicit grant, and every decision is audit-logged with its reason.
- **Department Exchange** — cross-department requests with the full
  lifecycle (submitted → received → assigned → approved → package →
  completed), receiving-manager-only review, four sharing modes (information
  response, document sharing, temporary data access, controlled task
  execution), field-level masking, integrity digests, expiry sweeps and
  immediate revocation.
- **Delegated agent credentials** — agents never inherit human sessions:
  scoped, expiring, revocable capability tokens (allowed tools/actions,
  resource scopes, classification ceiling) revalidated before every action.
- **Security validation suite** — 13 automated negative tests (cross-department
  denial, classification ceilings, suspended accounts, expired/revoked
  grants, deny dominance, agent isolation) runnable from the UI or API; must
  PASS before rollout.
- **Organization API** — 32 routes under `/api/makos/org/*`, every state
  change flowing through the policy engine with the acting employee.

### Data Providers (guided onboarding)

- **Real drivers, all majors**: PostgreSQL, MySQL, MariaDB, MongoDB, Redis,
  DuckDB, SQLite — connect what the company already runs on.
- **Read-only by design**: SQL statement allowlist, Redis command allowlist,
  Mongo read-stage guard; writes are rejected before any driver call.
- **Governed**: connections are department-owned resources; credentials are
  sealed with AES-256-GCM at rest and never returned; queries, tests and
  schema discovery all pass the policy engine; row caps + 15s timeouts.
- **Mercury data query API** now flows through the org policy gate.

### Packaging & Delivery (first installable product package)

- Multi-stage `Dockerfile` (non-root runner, standalone server, runtime
  externals, healthcheck), `compose.yaml` with persistent volumes and an
  optional managed Postgres profile, `docker-entrypoint.sh` (first-boot schema
  apply).
- `.env.example` (placeholders only; compose refuses default secrets),
  `.dockerignore` (no data, secrets or weights in images).
- `scripts/`: install (sh + ps1), backup/restore, upgrade; `dev-db-servers.sh`
  for provider E2E.
- CI (`ci.yml`): lint → typecheck → build → engine suite → compose validation
  → container build → boot → health → restart persistence.
- Release (`release.yml`): gate, versioned immutable GHCR images with
  provenance + SPDX SBOM, `stable`/`latest` only after the gate passes.
- `docs/operations/`: quick-start, self-hosting, configuration reference,
  backup-restore, upgrade-and-rollback, troubleshooting, release guide.

### Verified on this build

- Organization Core engine suite: **86/86 PASS** (incl. the Blueprint §24 GPU
  procurement scenario end-to-end: request → review → masked package →
  broker access → tamper refusal → revocation).
- Live API suite: **24/24 PASS** over HTTP.
- Real provider E2E against local servers: PostgreSQL 17.12, MariaDB 11.8.9,
  Redis 8.0.2, DuckDB, SQLite — live queries, read-only enforcement,
  cross-department denial.
- Security validation: **13/13 PASS** (engine, API and browser).
- Browser/VLM audit: 8 screenshots PASS (deck, company, org chart, access,
  exchange, providers, security, validation).

## v0.12.0 — CONTEXT ENGINE (.mctx)
## v0.11.0 — REASONING CORE (MDRC)
## v0.10.0 — UNIFIED DECK
## v0.9.0 — SUPER RAG
