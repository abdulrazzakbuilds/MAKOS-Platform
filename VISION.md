# MAKOS - Vision & Architecture

**MAKOS is the world's first agent operating system built on its own knowledge base.**
Not an OS for humans driving computers (Windows, macOS, Linux) - an OS for
AI agents and humans working end to end. The machine it operates is the
workforce itself: agents, knowledge, data and automations. The operator is
your business.

---

## 1. The thesis

Every previous operating system allocates **computing resources** - CPU,
memory, files - for a human at a screen. MAKOS allocates **work** -
questions, missions, documents, pipelines - across a mesh of AI agents,
with humans directing, reviewing and deciding.

The mapping is exact:

| Computer OS concept | MAKOS equivalent | Surface |
| --- | --- | --- |
| Shell / terminal | **HUMAIN** - natural language is the command line | Command Center |
| Processes | **Agents** - the workforce, on call | Agents |
| Scheduler / jobs | **Missions** - governed objectives with progress | Missions |
| Filesystem | **Knowledge base** - documents with grounded answers | Knowledge |
| Devices / I/O | **Data sources** - live SQL and analytics | Data Studio |
| Services / daemons | **Actions, Workflows, Skills** - automation and capability | Work cluster |
| Driver layer | **Models** - Z.ai GLM through the model gateway | Models |
| System monitor / admin | **System** - health, usage, governance | System |

What a business buys is not a chat app with extra tabs. It buys an
operating system: one place where its teams ask, delegate, verify and
govern - while the AI workforce runs underneath.

## 2. The console - the human surface

The interface is **the MAKOS Console** (v1.0), an operator's cockpit -
premium, calm, credible. Not a desktop, not a chat app: an instrument
panel for an AI workforce. Design laws:

1. **A Kernel Rail, not a dock.** The left rail groups eight workspaces
   the way work moves - **Operate** (Home, Agent, Missions), **Understand**
   (Knowledge, Data), **Run** (Workforce, Automations), **Govern** (System).
   On mobile it becomes a thumb tab strip with the same five primary
   destinations.
2. **Home is the front door.** One question - *What needs doing?* - an
   ask bar that hands off directly to the agent, four quiet live numbers,
   recent missions, system activity and the plane map. A first-time
   executive understands the product from this page alone.
3. **The Agent console is the flagship surface.** Sessions in a side
   list, a streaming conversation with live tool traces, plans, artifacts
   and citations, a composer that always says how the agent works.
4. **The kernel line.** A 2px live heartbeat under the top bar - it
   sweeps while the system executes and rests when idle. The state of
   the work, always honest, never decorative.
5. **⌘K everywhere.** The command palette jumps to any workspace or
   turns any typed phrase into an agent hand-off.
6. **Hide the machinery, keep the truth.** Plane codenames, circuit
   breakers, retry queues and token math stay one level down (System,
   diagnostics detail). The business surface speaks product language:
   Agent, Missions, Knowledge, Data, Workforce, Automations.
7. **One controlled accent.** Warm paper neutrals, deep kernel teal,
   hairlines over shadows, small radii, dense honest tables - light and
   dark themes held to the same standard.

## 3. The kernel - the agent substrate

Under the deck, the MAKOS kernel runs six planes:

```
                         ┌──────────────────────────┐
        humans           │        THE DECK          │  Command Center · Missions
   ────────────────────► │  (humans direct, agents  │  Agents · Knowledge · Data
        teams            │       operate)           │  Actions · Workflows · System
                         └────────────┬─────────────┘
                                      │  natural language, missions, review
                         ┌────────────▼─────────────┐
                         │     HUMAIN (master)      │  routes, plans, explains
                         └────────────┬─────────────┘
              ┌────────────┬──────────┼──────────────┬─────────────┐
              ▼            ▼          ▼              ▼             ▼
        ┌──────────┐ ┌──────────┐ ┌────────┐  ┌───────────┐ ┌──────────┐
        │ DATA     │ │ KNOWLEDGE│ │ ACTION │  │ AGENTS    │ │ RUNTIME  │
        │ plane    │ │ plane    │ │ plane  │  │ mesh      │ │ models   │
        │ SQL·srcs │ │ docs·RAG │ │ files  │  │ personas  │ │ Z.ai GLM │
        └──────────┘ └──────────┘ └────────┘  └───────────┘ └──────────┘
              └────────────┴─────┬──────┴─────────────┴─────────────┘
                                 ▼
                     ┌────────────────────────┐
                     │   THE KNOWLEDGE BASE   │  the substrate - every
                     │  documents · chunks ·   │  answer is grounded in it
                     │  memory · audit trail  │
                     └────────────────────────┘
```

- **The knowledge base is the root filesystem.** Every answer, mission
  outcome and agent memory is stored, chunked, embedded and auditable
  inside it. The OS runs *on top of* its own knowledge base - that is
  the founding claim.
- **HUMAIN is the shell.** One master agent that routes each question
  across the planes, shows a live plan while it works, and returns the
  answer with citations and artifacts.
- **The planes are kernel subsystems** (data, knowledge, action, agents,
  runtime) with circuit breakers, latency EMA and retry budgets - the
  diagnostics suite verifies all of them (14/14 green).
- **Missions are the unit of delegated work**: an objective, an owner,
  a progress trail, a verifiable outcome. Agents carry them, humans
  approve them.
- **Models are the driver layer**: Z.ai GLM through a metered gateway,
  with usage visible in System - never in the way, always accountable.

## 4. The unification - every capability, one system

MAKOS unifies data intelligence, grounded knowledge, the agent workforce and
governed automation into one operating system, rebuilt natively on the kernel:

| Capability family | What it delivers | Where it lives |
| --- | --- | --- |
| **Data intelligence** | Plain-language questions over connected ledgers, read-only execution, saved queries, dashboard-grade charts | Data Studio, Command Center charts |
| **Grounded knowledge** | Documents, hybrid retrieval, citations, workspace settings | Knowledge, HUMAIN grounded answers |
| **Agent workforce** | Assistant personas with prompt models, test bench, comparison, message edit-turn, model hosting | Agents, Models, Command Center persona binding |
| **Governed automation** | Missions with steps and verdicts, action deck (files, sandbox, browser, generation, perception), memory with importance decay | Missions, Actions, System memory |

## 5. For business - teams, not tabs

MAKOS is delivered to organizations. The design assumes:

- **Different teams, one deck.** Analysts live in Data Studio, ops in
  Missions and Actions, knowledge managers in Knowledge, platform in
  System. The clusters are the org chart of the work.
- **Governance is first-class.** Health, usage, audit, API keys and
  memory controls are in System - the administrator's surface.
- **Trust is engineered.** Citations on answers, verdicts on missions,
  circuit breakers under load, honest status at the bottom edge. When
  something degrades, the system says so plainly.

## 6. Where it goes

- **Spaces** - per-team knowledge partitions with shared missions.
- **Human approval gates** - missions that pause for a decision.
- **Agent-to-agent delegation** - HUMAIN composing the workforce per
  objective.
- **Scheduled missions** - work that wakes itself up.
- **Enterprise identity** - SSO, roles, per-plane permissions.

MAKOS is not a feature list. It is the position that the next operating
system is not for computers at all - it is for the workforce, human and
artificial, that runs on knowledge.

## v0.9 - Super RAG + Memory Core (addendum)

**Super RAG (the knowledge retrieval system):** Spider brings knowledge
in - approved external pages crawled, extracted, hashed and versioned.
MAKOS organises and retrieves it - Key Map (exact), BM25+vector hybrid,
live SQL, the knowledge graph - fused by Reciprocal Rank Fusion and
reranked into provenance-rich evidence packs. Octopus X reasons over
it - retrieval planning, grounded synthesis with mandatory citations,
a deterministic answer verifier, and approval-gated memory proposals.
MAKOS Memory preserves the useful results. Octopus X never touches the
databases directly: retrieval, access control, versioning and writes
remain explicit software services.

**Memory Core (long-term task resilience):** long missions checkpoint
their entire working state after every step. If an AI is interrupted at
step 44 of 50 - crash, budget, protocol break - the system hands the
task to a NEW AI from exactly step 44: transcript, findings and
artifacts intact. Zero loss. The AI company becomes resilient to the
mortality of any individual employee.

**Local-first models:** Antigravity joins the hire catalog, and the
operator's own small models - Gemma, Llama, Qwen, Mistral via Ollama,
LM Studio or vLLM - work as employees on the same machine, privately.
When the local runtime is offline the stitched Z.ai gateway carries
the work.

**The tools arsenal (UI-TARS merger):** the browser operator (DOM-first
hybrid strategy) and the computer operator (system snapshot, process
list, guarded launch) extend the employee tool belt to full computer
and web automation.

**Theme studio:** the deck ships in two builds - Deep Space and the
bright daylight build - with the operator's own custom accent color
applied across every surface at runtime.

## v0.9.1 - the Tool/Skill Library (addendum)

The AI company now has a hiring bench. The wshobson/agents library -
199 professional agent personas, 186 skill playbooks and 103 command
workflows across 91 domains - is raw-extracted into MAKOS as a
first-class library: agent templates are HIRE-able straight into AI
HQ with their original system prompts as job descriptions
(permission- and tool-mapped to the MAKOS belt), and skill/command
playbooks ATTACH to existing employees like handing over an SOP. The
bench scales the org from a handful of generalists to a deep
specialist roster without writing a single new persona by hand.
