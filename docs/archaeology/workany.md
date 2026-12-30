# Archaeology: workany → MAKOS device/desktop runtime plane

> Study dossier for the MAKOS desktop agent experience ("MARS action plane"
> already borrowed WorkAny's public feature set once — see
> `workany-analysis.md`, which reconstructed capabilities from open references
> before the source was available). This dossier now studies the ACTUAL open
> source (TypeScript) and extracts runtime, sandbox, consent and tooling
> patterns. Paths relative to `references/workany`.

## 0. Identity & license — READ FIRST

- **WorkAny Community License** (`LICENSE`): Apache-2.0-based but NOT OSI open
  source. Key conditions: (1b) a commercial license is required to develop and
  distribute derivative works; (1c-i) you may NOT operate a multi-tenant
  service off the source; (1c-ii) you may not remove logo/copyright from the
  `src/` frontend; (3) no use of the WorkAny name/marks in derivative products.
- Consequence for MAKOS: **no code copying, even attribution-style.** Extract
  interface shapes and interaction patterns only; re-express everything. Do
  not reuse component code, CSS or the `~/.workany` directory naming.
- Sponsor-linked defaults (302.ai) are marketing, not architecture — ignore.
- Stack: React 19 + Vite + Tailwind 4 frontend (`src/`), Hono backend
  (`src-api/`), Tauri 2 + Rust (`src-tauri/`, 288 lines — deliberately thin).

## 1. Architecture map

Three processes, one app:

| Layer | Path | Role |
|---|---|---|
| Desktop shell | `src-tauri/src/lib.rs` | Tauri 2: spawns the API sidecar as a bundled binary on port 2620 (dev: port 2026 external), owns SQLite (`workany.db`) migrations via `tauri_plugin_sql`, kills port squatters on boot, kills sidecar on exit |
| API backend | `src-api/src/index.ts` (Hono) | agent runtime + sandbox + preview + providers + files + MCP HTTP endpoints; SSE streaming; hot-reload-aware cleanup (stops ACP runtimes, previews, provider manager) |
| UI | `src/app/`, `src/components/` | Home / TaskDetail / Library pages, plan approval, virtual computer, artifact previews |

Key structural facts:

- **The agent runs IN-PROCESS in the API server** — no external CLI process.
  `src-api/src/extensions/agent/codeany/index.ts` adapts the
  `@codeany/open-agent-sdk` `query()` generator to a uniform `IAgent` interface
  (`src-api/src/core/agent/`). This is the "runs entirely in-process with no
  external CLI dependency" claim in the README, and the pattern MAKOS should
  keep for its own server-side agent (MAKOS already does this in
  `src/lib/humain/loop.ts`).
- **Two registries mirror each other**: agents
  (`src-api/src/core/agent/registry.ts` + `plugin.ts` with
  `defineAgentPlugin`) and sandboxes
  (`src-api/src/core/sandbox/registry.ts` + `plugin.ts` with
  `defineSandboxPlugin`). A single `ProviderManager`
  (`src-api/src/shared/provider/manager.ts`) registers both categories,
  switches providers, and emits events — the "provider" abstraction covers
  agent runtimes AND sandboxes AND (UI-facing) model providers
  (`src-api/src/app/api/providers.ts` exposes availability + current +
  switch + test).
- **Config**: `~/.workany/` (config.json, mcp.json, skills/, logs/, cache/,
  sessions/) via `src-api/src/config/constants.ts`; search paths
  `./workany.config.json`, `./config/workany.json`; loader
  `src-api/src/config/loader.ts`.
- **Client data model** (Tauri SQLite, `src-tauri/src/lib.rs` migrations 1-7):
  `tasks` (prompt/status/cost/duration/favorite/session_id/task_index),
  `messages` (type/content/tool_name/tool_input/tool_output/tool_use_id/
  subtype/error_message/attachments), `files` (name/type/path/preview/
  thumbnail/is_favorite), `settings` (kv), `sessions` (prompt/task_count).
  The web build mirrors this in IndexedDB (`src/shared/db/database.ts`) with a
  runtime pick (`isTauriSync()`); task status is derived from message types
  (`updateTaskFromMessage`).

## 2. Desktop agent lifecycle (the plan→approve→execute contract)

- **Phase 1 planning** (`POST /agent/plan`, `src-api/src/app/api/agent.ts`):
  a separate agent session with `allowedTools: []` (NO tools) runs
  `PLANNING_INSTRUCTION` (`src-api/src/core/agent/base.ts`) — the model must
  classify SIMPLE (direct JSON answer) vs COMPLEX (emit a JSON plan
  `{goal, steps[{id,description}], notes}` with short WHAT-not-HOW steps).
  The plan is stored in a global in-memory plan store (`shared/services/agent.ts`
  `globalPlanStore`) and streamed as SSE.
- **Phase 2 execution** (`POST /agent/execute`): takes `planId`; the executor
  prompt is `formatPlanForExecution(plan, cwd, sandboxOpts, language)` — the
  plan is injected as a structured checklist; plan is deleted after execution.
- Legacy `POST /agent/` = plan+execute in one call; `POST /agent/chat` is a
  lightweight direct-LLM path (bypasses the agent SDK) used for quick
  questions and follow-up chat.
- Session lifecycle (`shared/services/agent.ts`): nanoid sessions with
  AbortControllers in an active map; `/agent/stop/:id` aborts; `/agent/title`
  generates short task titles; `createSession('plan'|'execute')` phases.
- Frontend orchestration `src/shared/hooks/useAgent.ts` (3,019 lines — the
  client's state machine): SSE consumption, step-status inference from tool
  events, plan approval flow, ACP permission mediation, background task
  registry.
- **Consent UX**: `src/components/task/PlanApproval.tsx` renders goal + numbered
  steps with per-step status (pending/in_progress/completed/failed/cancelled)
  and APPROVE / REJECT buttons while `isWaitingApproval`. Execution only
  starts on approval — the only human gate, deliberately simple. Follow-up
  questions ride `QuestionInput.tsx`.
- **Agent modes**: `ConversationMode = 'chat' | 'agent:${runtimeId}'`
  (`src/shared/db/settings.ts`) — the same chat input can target the
  in-process agent OR an external ACP runtime; selector in
  `src/components/shared/AgentModeSelector.tsx`; last mode persisted in settings.

## 3. External agent runtimes over ACP (the sleeper feature)

- `src-api/src/shared/services/acp.ts` + `POST /agent/acp` +
  `POST /agent/permission`: the app can drive ANY Agent-Client-Protocol agent
  (e.g. OpenCode) as a stdio child process.
  - Spawn with resolved executable (PATH lookup via login shell, X_OK check),
    per-task cwd, quoted arg parser, stderr ring buffer (8k tail).
  - Model injection via env (`OPENCODE_CONFIG_CONTENT` with an inline
    provider config: `@ai-sdk/anthropic` or `@ai-sdk/openai-compatible`,
    apiKey/baseURL, `workany/<model>` naming).
  - `initialize` → `buildSession` → optional `setConfigOption` to select the
    preferred model from the runtime's declared config options (provider-
    qualified match, ends-with fallback).
  - `session.requestPermission` is forwarded to the frontend:
    `pendingPermissions` map keyed by request id; `POST /agent/permission`
    resolves with the user's choice (approve picks preferred option kinds;
    cancel resolves everything on exit). This is the consent pattern MAKOS
    should copy for ANY subprocess agent it hosts.
  - Session updates mapped to the same AgentMessage stream as the native
    agent (tool_use/tool_result/text), with 10k-char tool-detail truncation.
- Hot-reload cleanup closes all ACP children on server restart
  (`closeAllAcpRuntimes()` in `src-api/src/index.ts`).

## 4. Sandbox design

- Interface (`src-api/src/core/sandbox/types.ts`): `ISandboxProvider` with
  `isAvailable/init/exec/runScript/stop/shutdown/getCapabilities` (+ optional
  `setVolumes`); `SandboxCapabilities{supportsVolumeMounts, supportsNetworking,
  isolation: 'vm'|'container'|'process'|'none', supportedRuntimes,
  supportsPooling}`; exec options `{command,args,cwd,env,timeout,image}` and a
  result carrying the PROVIDER identity (type/name/isolation) so the UI can
  label the isolation level honestly.
- Providers (`src-api/src/extensions/sandbox/`):
  - `native.ts` — direct host exec, explicitly "No Isolation", always
    available (fallback); default shell per-OS; script runtime auto-detect by
    extension (.py→python3, .ts→tsx, .js→node).
  - `codex.ts` — OpenAI Codex CLI sandbox (bundled target-triple binary,
    bundled Node for JS, no network).
  - `claude.ts` — Anthropic `@anthropic-ai/sandbox-runtime` (`srt` binary
    discovery: which/where, common paths, `SRT_PATH` env).
  - `docker` / `e2b` types declared (images `node:18-alpine`,
    `python:3.11-slim`, `bun`) — the extension surface is open strings.
- **Pool** (`src-api/src/core/sandbox/pool.ts`): per-image instance pool with
  `acquire/release`, LRU eviction when full (default max 5), in-use flags,
  pool stats; `IPoolableSandboxProvider.execPooled` for auto management.
- **Fallback chain** (`src-api/src/app/api/sandbox.ts`):
  `getProviderWithFallback` tries the preferred provider, checks
  `isAvailable()`, falls back to native and reports `usedFallback`. Default
  provider = `codex` (`config/constants.ts`).
- **Network-package heuristic** (`/sandbox/run/file`): a curated list of
  network-dependent packages (requests, httpx, axios, puppeteer, playwright…)
  forces the native provider because the codex sandbox blocks all network —
  a pragmatic policy, though it weakens isolation.
- Endpoints: `/sandbox/available` (provider + isolation + fallback reason),
  `/sandbox/images`, `/sandbox/exec`, `/sandbox/exec/stream` (SSE line
  streaming), `/sandbox/run/file` (auto runtime + volume mount of workDir →
  /workspace + packages), `/sandbox/run/node` (script content → temp file),
  `/sandbox/stop-all`. Sandbox cannot write host files — results return via
  stdout and the agent re-materializes them with the Write tool.
- **In-process agent bypass**: the CodeAny adapter runs the SDK with
  `permissionMode: 'bypassPermissions'` and `maxTurns: 200` — the sandbox is
  the isolation boundary, not the agent (contrast with the approval-first
  pattern in the hermes stack; MAKOS should not adopt bypass).

## 5. Built-in tools (in-process runtime)

- The SDK tool surface is allow-listed per call
  (`ALLOWED_TOOLS` in `extensions/agent/codeany/index.ts`): Read, Edit, Write,
  Glob, Grep, Bash, WebSearch, WebFetch, Skill, Task, LSP, TodoWrite — plus
  MCP servers merged at runtime.
- Working directory discipline: every task gets
  `~/.workany/sessions/<slug|taskId>` (`getSessionWorkDir`) — slug from the
  prompt (CJK stripped) + taskId suffix; the workspace instruction is
  injected into the prompt ("ALL files must be saved to: <cwd>"), so the model
  is path-jailed by convention, sandbox by config.
- Image attachments: base64 → saved to disk in the session dir; a
  "MANDATORY IMAGE ANALYSIS" prompt forces the model to Read each image
  before answering.
- Conversation history: token-estimated (len/4) windowed context with a
  minimum of 3 recent messages and an explicit truncation notice.
- Error UX contract: failures are mapped to sentinel strings
  (`__API_KEY_ERROR__`, `__CUSTOM_API_ERROR__|<baseUrl>|<logpath>`,
  `__INTERNAL_ERROR__|<logpath>`) the UI pattern-matches to friendly setup
  errors; log file path is surfaced to the user.

## 6. MCP integration

- Client config: `~/.workany/mcp.json` (`{mcpServers: {name: {stdio|http|sse
  config}}}`, both envelope and bare shapes accepted —
  `src-api/src/shared/mcp/loader.ts`); merged per-run into the SDK options.
- Claude interop: `src-api/src/app/api/mcp.ts` also reads/writes
  `~/.claude/settings.json` MCP blocks — WorkAny positions itself as a
  friendly neighbor to an existing Claude Code install (same trick as skills
  below).
- **Agent-as-MCP-server**: `src-api/src/extensions/mcp/sandbox-server.ts`
  exposes `run_script` over stdio MCP so the agent uses sandbox execution as
  a first-class tool instead of curl. MAKOS's MCP host should expose its own
  capability lanes the same way.

## 7. Skills

- SKILL.md frontmatter (name/description/license/author/version/
  argument-hint) parsed with a deliberately tiny YAML reader
  (`src-api/src/shared/skills/loader.ts`).
- Sources: user dir `~/.claude/skills` (Claude Code skills, loaded via SDK
  `settingSources: ['user']`) AND app dir `~/.workany/skills`; built-in skills
  are installed to `~/.workany/skills/` on first boot (`installBuiltinSkills`
  in `src-api/src/index.ts`); per-run toggles `skillsConfig.{enabled,
  userDirEnabled, appDirEnabled, skillsPath}`.
- Settings UI tab lists/annotates skills (`src/components/settings/tabs/SkillsSettings.tsx`).

## 8. Artifacts & preview

- **Static previews** (`src/components/artifacts/`): dedicated viewers for
  Pptx, Pdf, Docx, Excel, Video, Audio, Image, Code, Font, WebSearch results,
  plus a FileTooLarge guard — each artifact type gets a real preview, not a
  download link.
- **Live Vite preview** (`src-api/src/shared/services/preview.ts` + `app/api/preview.ts`
  + `src/components/task/VitePreview.tsx`): the API spawns a per-task `vite
  dev` server in the task workspace — generated package.json + vite config
  (port auto-assign from a range, `--strictPort` no, host 127.0.0.1, 120s
  startup timeout covering `npm install`), max concurrent previews, manager
  tracks spawn PIDs; UI opens the port in an iframe with HMR. `isNodeAvailable()`
  probe first; `/preview/node-available` endpoint.
- **Library** (`src/app/pages/Library.tsx`): every produced file is recorded
  (type, preview, thumbnail), grouped by task, favorites toggle —
  artifacts are first-class app objects, not log noise.
- **Virtual computer panel** (`src/components/task/VirtualComputer.tsx`): a
  desktop-style pane rendering tool activity by lane — terminal (streaming
  live output), file tree, editor, search, browser, code — mapping tool names
  to visual metaphors (Bash→terminal, Read/Edit→file/edit, WebSearch→globe).

## 9. Tauri app state & lifecycle details

- Sidecar: production spawns the bundled `workany-api` binary (PORT=2620),
  logs stdout/stderr with prefixes, stores the child for exit cleanup, and
  port-kills orphans (lsof/-9 on unix; netstat/taskkill on Windows) before
  spawn AND on exit. Dev mode: sidecar disabled, expect `pnpm dev:api` on 2026.
- SQLite via `tauri_plugin_sql` with versioned migrations (7 so far) — schema
  changes are append-only ALTERs + new tables, exactly the shape that keeps
  upgrades safe.
- Capabilities: `tauri_plugin_opener`, `tauri_plugin_fs`,
  `tauri_plugin_shell` (sidecar + exec). `entitlements.plist` present for
  macOS signing.
- No remote account, no device pairing, no cloud sync — fully local-first;
  the "Account" settings tab is placeholder-level. Device identity for MAKOS
  must come from the other stack (hermes `gateway/pairing.py` /
  `tools/user_device/`), not this repo.

## 10. Consent & permission UX patterns (summary)

1. Plan approval card (goal + steps + approve/reject) — gate before ANY tool
   execution in the two-phase mode.
2. ACP permission requests surfaced from the runtime to the UI with
   approve/cancel; resolved over an idempotent HTTP endpoint.
3. Sandbox isolation labels (VM/container/process/none) shown with every
   exec result — the user always knows what isolation they got.
4. Fallback reporting: `usedFallback` + `fallbackReason` in
   `/sandbox/available`.
5. One-click "stop" per session; abort controllers threaded through the
   whole backend.
6. What it lacks (vs hermes): no per-command allowlists, no guardian LLM, no
   expiring rules, no refusal on unattended runs — `bypassPermissions` in the
   SDK. MAKOS should take workany's UX simplicity + hermes's approval depth.

## 11. Architecture controls MAKOS should take

| # | Control | Take | Disposition |
|---|---|---|---|
| B1 | Two-phase plan→approve→execute with a tool-less planning call and a JSON plan contract | explicit consent before mission execution | ADAPT (missions) |
| B2 | ACP subprocess runtimes with permission mediation + inline provider config via env | pluggable external executors behind one chat surface | ADOPT_PATTERN (device runtime, defer) |
| B3 | ISandboxProvider interface with capabilities + isolation levels, plugin registry, honest per-result provider labeling | sandbox abstraction for MAKOS devices | ADOPT_PATTERN (device runtime, defer) |
| B4 | Sandbox instance pool (per-image acquire/release, LRU eviction, stats) | warm sandbox reuse for missions | ADAPT (device runtime, defer) |
| B5 | Provider fallback chain with availability probes + reported reason | graceful degradation UX | ADOPT_PATTERN |
| B6 | Per-task session workdirs (`sessions/<slug>-<id>`) + prompt-jailed output paths | task workspace hygiene | ADOPT_PATTERN (missions) |
| B7 | Artifact library: record every produced file with type/preview/thumbnail/favorite, grouped by task | MAKOS artifacts page for HUMAIN missions | ADAPT (missions/UI) |
| B8 | Type-specific artifact viewers (pptx/pdf/docx/xlsx/media/code/font) | preview everything, not just markdown | ADAPT (UI) |
| B9 | Live Vite preview manager (generated config, port range, PID tracking, concurrency cap, node probe) | live website preview for generated sites | ADAPT (missions/UI) |
| B10 | MCP config in user home + Claude interop + agent-as-MCP-server exposing run_script | neighborly MCP host | ADOPT_PATTERN (core/mcp-host) |
| B11 | Skills from multiple dirs with per-run toggles + builtin install on first boot | skill source layering | ADAPT (skills) |
| B12 | Tauri sidecar lifecycle: port-kill orphans, prefixed logs, exit cleanup, dev/prod split | device app runtime hygiene | ADOPT_PATTERN (device runtime, defer) |
| B13 | Versioned SQLite migrations owned by the desktop shell; IndexedDB mirror for web | client-side durable state | ADOPT_PATTERN (device runtime, defer) |
| B14 | Background task registry in the UI (parallel tasks, switching, listeners) | multi-mission UX | ADAPT (missions/UI) |
| B15 | Mode selector chat vs `agent:<runtimeId>` on one input | unified conversation surface across runtimes | ADOPT_PATTERN (UI) |
| B16 | Sentinel error strings (`__API_KEY_ERROR__`) + log-path surfacing for setup errors | friendly failure contract | ADAPT (UI) |
| B17 | `bypassPermissions` + `maxTurns: 200` defaults | rejected — MAKOS keeps approval-first | EXCLUDE |
| B18 | Network-package list forcing native provider | rejected — weakens isolation silently | EXCLUDE |
| B19 | Sponsor/provider-specific API endpoints (302.ai style) | not needed | EXCLUDE |
| B20 | IndexedDB fallback DB for browser | MAKOS is app/server-first | DEFER |

## 12. Licensing notes (summary)

- WorkAny Community License (Apache-2.0 + conditions): NO derivative
  distribution without a commercial license; NO multi-tenant service from the
  source; logo/copyright in `src/` must not be removed. MAKOS extracts
  PATTERNS ONLY — zero code, component, or asset copying; no `~/.workany`
  path naming; no UI text reuse.
- `@codeany/open-agent-sdk` and `@agentclientprotocol/sdk` are separate
  dependencies with their own licenses — if MAKOS adopts an in-process SDK or
  ACP, use those libraries directly per their licenses, not workany's
  adapter code.
- Safe reuse: the `ISandboxProvider`/`SandboxCapabilities` interface SHAPE,
  the plan JSON contract, and the UX flow diagrams are ideas — fine to mirror;
  implementations must be re-authored.
