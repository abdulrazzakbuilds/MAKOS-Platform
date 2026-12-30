# Archaeology: hermes-agent → HUMAIN (master agent plane)

> Study dossier for the MAKOS master agent ("HUMAIN"). The basic agent loop was
> already ported faithfully in a prior session (`src/lib/humain/loop.ts`,
> `sessions.ts`, `skills.ts`, `memory.ts`, `soul.ts`, `registry.ts`,
> `src/lib/makos/humain/runtime.ts`). This dossier therefore concentrates on
> what that port MISSED: scheduling, gateway/channels, terminal backends,
> session-persistence internals, memory internals, skills lifecycle, subagent
> delegation, model routing, MCP, secrets, approvals and the sandbox tool
> design. All source paths are relative to the upstream clone root
> (`references/hermes-agent`). Python 3.11+ monorepo, ~460 modules.

## 0. Identity & license

- MIT © 2025 Nous Research (`LICENSE`). Pattern extraction is unambiguously
  permitted; do not copy code verbatim into MAKOS (clean-room re-expression only).
- **Credential/OAuth notice** (appended to the MIT license text): forks and
  redistributions must register their OWN Google Cloud OAuth client and must
  NOT reuse the upstream OAuth Client ID; the "Connect with Gemini" grant does
  not transfer. Any MAKOS Google-backed feature needs its own client from day one.
- Repo culture doc `AGENTS.md` is the fastest architecture map — 12k chars of
  invariants. Worth re-reading before designing any HUMAIN subsystem.

## 1. Architecture map

### Entry points (process model)

| Entry | File | Role |
|---|---|---|
| CLI REPL | `cli.py` (`HermesCLI`) + `hermes_cli/cli_*_mixin.py` | interactive chat, slash-command registry |
| Agent facade | `run_agent.py` (`AIAgent`) + `agent/turn_*.py` | the turn loop; assembled from mixins (`agent/turn_facade.py`, `client_lifecycle.py`, `stream_delivery.py`, `session_persistence.py`, `agent/compaction/turn/facade.py`) |
| Messaging gateway | `gateway/run.py` | ONE long-lived gateway process per host serving every profile; phases in `run_*.py`, sessions in `session*.py` |
| Cron ticker | `cron/scheduler.py` + `cron/worker_bootstrap.py` | in-gateway ticker + restart-safe external worker (`-m cron.scheduler`) |
| Headless tick | `hermes cron tick` (`scheduler_gateway_gate.py`) | external scheduler entry; REFUSES to spawn a gateway |
| TUI gateway | `tui_gateway/` + `ui-tui/` | JSON-RPC host for the terminal UI; Desktop attaches the same way |
| ACP adapter | `acp_adapter/` | editor integration (Zed-style Agent Client Protocol server) |
| Desktop app | `apps/desktop/` | Electron/Tauri-class app; state authority lives in the backend, never the client |

Process invariants worth stealing wholesale:
- **One core serves CLI, TUI, Desktop, Webapp, ACP and messaging** — surface
  differences are adapters, not forks of the loop (root `AGENTS.md`).
- **One gateway per host for every profile** (multiplexing); per-profile
  gateways are explicitly forbidden.
- Agents are cached per session (`gateway/run_agent_cache.py`) with TTL/LRU and
  memory-pressure eviction; every eviction re-enters the OWNING profile's scope
  before `on_session_end` flushes memory.

### Config system

- `~/.hermes/config.yaml` = behaviour (documented key-by-key in
  `cli-config.yaml.example`, 137KB); `.env` = **secrets only** (a new `HERMES_*`
  env var for non-secret config is a rejected PR).
- All paths through `hermes_constants.py::get_hermes_home()`; profile-aware
  ("one process serves many profiles" — see §8).
- `hermes_yaml.py`, `hermes_state.py` (+ `hermes_state_loop_guard.py`,
  `hermes_state_registry.py`) manage state files and a registry to prevent
  re-entrant state writes.

### Persistence layer (what our port oversimplified)

- `persistence/` = Protocol repositories (typed records, error taxonomy in
  `core/errors.py`, `StoreAdmin` in `core/admin.py`) implemented twice: SQLite
  (`persistence/sqlite/`) and an in-memory reference (`tests/contracts/_reference/`)
  with contract tests on both. Callers reach storage ONLY through
  `persistence_assembly.py`; a CI guard (`scripts/ci/check_backend_imports.py`)
  fails any direct `sqlite3`/`state.db` access.
- Session search is FTS5 with lineage dedupe (`tools/session_search_tool.py`):
  DISCOVERY / SCROLL (±window around an anchor message) / SEARCH-IN-SESSION /
  READ / BROWSE modes, no LLM calls — pure DB messages. Subagent, kanban and
  tool sessions are hidden from user-facing search.
- Schema evolution: new column = one line in `SCHEMA_SQL` (`persistence/sqlite/_schema_ddl.py`);
  `_reconcile_columns` backfills existing stores; `SCHEMA_VERSION` bumps only
  for data migrations. Reader processes use `open_persistence_reader()`
  (never create/repair another process's store).
- Retention: `session_retention.py` + `tools/web_result_cache.py`,
  `storage_limits.py`, `storage_space.py`, `storage_user_copy.py` (user-copy of
  storage), `trajectory_compressor.py` (research: compress trajectories for
  training-data generation — the "self-improving" research loop).

## 2. Planning / todo (in-loop task list)

- `tools/todo_tool.py`: in-memory **revisioned** TodoStore on the agent (one per
  session), `MAX_TODO_ITEMS=256`, `MAX_TODO_CONTENT_CHARS=4000`; every call
  returns the FULL list (one `todo_list` tool: pass `todos` to write, omit to
  read). A monotonic revision lets UI clients reject stale updates.
- The list is **re-injected after context compression** as a synthetic user row
  with a stable header/footer (`TODO_INJECTION_HEADER` /
  `agent/conversation_compression_todo.py`) so it survives the only sanctioned
  cache break.
- Kanban (see §6) is the durable multi-agent version; `agent/plan_prompt.py`,
  `plan_limits.py`, `plan_snapshot_sync.py` gate plan surfaces; `gateway/kanban_watchers*`
  deliver board notifications through chat platforms.

## 3. Memory internals (recall, curation, safety)

- `agent/memory_provider.py` (ABC) + `agent/memory_manager.py` (fan-out
  orchestrator). Only ONE external provider plugin may be registered at a time
  (tool-schema bloat); builtin provider always allowed.
- **Egress redaction is mandatory and fails closed**: every string handed to a
  provider goes through `agent/redact.py::redact_for_egress` (URLs masked too —
  providers archive what they receive; incident #115104). See also §9.
- **Stuck-provider admission control** (`memory_manager.py`): per (home,
  provider) — a call running >30s counts as stuck; ≥4 stuck calls close the
  gate (one probe per 60s to test recovery); hard cap 16 in-flight calls.
  Bounded thread pinning against a wedged backend.
- API versioning for providers: `on_pre_compress(messages, require_checkpoint=)`
  is introspected (`_accepts_require_checkpoint`) — v1 vs v2 contracts coexist.
- Session-end extraction + provider `on_session_end` run wherever the session
  ends (turn, eviction, shutdown, TUI teardown) under the OWNING profile's
  scope; provider background work uses `spawn_context_thread` (contextvars
  copied — a bare `threading.Thread` drops the profile scope).
- Recall context is built by `agent/memory_context.py` (`build_memory_context_block`,
  `StreamingContextScrubber`); >10k-char recall spills to tool-result storage
  (`agent/hook_output_spill.py`) instead of riding every prompt.
- `plugins/memory/query_rewrite.py` (memory provider plugin), Honcho dialectic
  user modeling as a catalog plugin; `agent/memory_cron_retention.py` keeps
  cron-run memories on a separate retention clock.
- `agent/insights.py`: InsightsEngine aggregates the SQLite DB into usage
  insights (tokens, estimated USD cost at 4dp, tool/skill usage, model/platform
  breakdowns) — `hermes insights` command surface.
- Memory nudges ("periodic nudges") are driven by `agent/periodic_scheduler.py`
  — ONE process-wide timer thread for all periodic callbacks (replaced 2-3
  sleeping threads per subagent; a blocked callback can't delay others; a
  raising callback is logged and rescheduled).

## 4. Skills (SKILL.md lifecycle)

- Two trees: `skills/` (bundled, loadable) and `optional-skills/` (shipped but
  inactive; `hermes skills install official/<cat>/<skill>` via
  `tools/skills_hub_official.py::OptionalSkillSource`).
- Frontmatter standard (`skills/AGENTS.md`): `name` (= dir name), `description`
  ≤ 60 chars, `version`, `author`, `license`, `platforms` OS gate
  (`[linux, macos]`), `metadata.hermes.tags/related_skills/config` (config keys
  prompted during setup, injected at load under `skills.config.<key>`).
- Hard authoring standards, mechanically tested
  (`tests/skills/test_authoring_standards.py`): prose must reference native
  tools in backticks (`terminal`, `read_file`, `patch`, `search_files`,
  `delegate_task`), never shell utilities the agent wraps; POSIX-only
  primitives must declare `platforms`; section order
  `When to Use → Prerequisites → How to Run → Quick Reference → Procedure →
  Pitfalls → Verification`; ~100-200 lines; scripts in `scripts/`,
  `references/`, `templates/` so the model doesn't re-write parsers.
- **Curator** (`agent/curator.py` + `curator_backup.py`): background
  maintenance over agent-created skills only. Usage ledger
  `~/.hermes/skills/.usage.json` (`tools/skill_usage.py`: counts, state
  active/stale/archived, `pinned`). Auto-archive (never delete; only user
  `curator purge` deletes) to `~/.hermes/skills/.archive/` (restorable), tar.gz
  snapshot before an LLM consolidation pass; LLM pass OFF by default
  (`curator.consolidate`) and routes through the auxiliary model. `hermes
  curator lock` makes a skill read-only to the agent; deletes refuse pinned
  skills while patch/edit still work.
- **Skills hub** (`tools/skills_hub*.py`): multi-source installer — ClawHub,
  GitHub, official/optional catalog — with guarded HTTP (`utils/url_safety.py`,
  SSRF-safe client), index cache, lock file, audit log, install/update/remove;
  `tools/skill_lock.py` + `skill_provenance.py` + `skill_revocation.py` pin and
  revoke skill origins; `tools/skill_linter.py`, `skills_ast_audit.py`,
  `skillevaluator_scan.py` lint SKILL.md + scripts.
- `tools/gateway_skills.py` exposes skill ops as gateway slash commands
  (`/skills`); `agent/skill_commands.py` injects a chosen skill as a USER
  message (prompt-cache-invariant); `agent/skills_index_delta.py` keeps the
  index incremental; `tools/skills_tool_dedup.py` dedupes overlapping skills.

## 5. Subagent delegation

- `agent/subagents/` (spawn, background, batch, child_run, continuation,
  auto_resume, output_schema, receipts, dispatch_receipts, worktree, routes,
  registry, redaction, live_log, worker_ledger, effect_fence…) +
  `tools/delegate_task_tool.py` / `delegate_tool_tasks.py`.
- Child = fresh `AIAgent` + own `task_id` (terminal session, file cache),
  parent's toolsets minus child-blocked tools, focused system prompt; parent
  sees only the summary, never intermediate tool calls.
- **Roles from depth, never from the model**: `leaf` (keeps `execute_code`,
  loses `delegate_task`) and `orchestrator` (keeps delegation; gated by
  `delegation.orchestrator_enabled`, bounded by `max_spawn_depth` default 1).
- Background mode: top-level model call returns a delegation id and re-enters
  through the async completion queue (`delegation.gateway_mode`); batches
  return as ONE completion or split into units by `group`
  (`delegation.independent_completions`); units of one call share one pool slot.
- `output_schema`: a failed validation keeps `status: completed` with raw text
  in `summary` + `schema_valid: false` — a child's result is never discarded.
- Durability ladder: background `delegate_task` is process-local; work that
  must survive restarts is a cron job or `terminal(background=True,
  notify_on_complete=True)`; interrupted children can be `continue`d
  (`delegation.auto_resume` for self-continuation).
- `heartbeat=N` emits heartbeat events (delta output only) through the shared
  daemon timer thread; `process_manage(action="handoff")` flips a child's
  background process to the parent so it survives the child's teardown;
  un-handed leftovers surface as `orphaned_processes` / `unread_completions`.
- Routes via delegation providers (`agent/delegation_provider.py`,
  `ctx.register_delegation_provider`; per-task model routing is deliberately
  OUT of core — plugin's job). Fails closed: unusable backend = tool error
  naming it; unroutable task refused alone.
- Child kernels/worktrees keyed and reaped (`code_kernel.shutdown_kernels_for_delegated_child`,
  `agent/session_worktrees.py`); effect fence for kanban board mutations
  (`agent/subagents/effect_fence.py` — delegated children cannot mutate the
  dispatcher's board root).

## 6. Scheduled tasks / cron (the big miss)

- Store `cron/jobs.py` (`~/.hermes/cron/jobs.json` + output markdown under
  `~/.hermes/cron/output/{job_id}/{timestamp}.md`); tick loop
  `cron/scheduler.py` with `scheduler_*.py` siblings.
- Schedule kinds: duration (`"30m"`), every-phrase (`"every monday 9am"`),
  5-field cron, ISO one-shot. Per-job: `skills`, `model`/`provider` pin,
  `script` (pre-run data-collection FILE under `HERMES_HOME/scripts/` whose
  stdout is injected into the prompt; `no_agent=True` = script IS the job —
  inline command strings refused at creation), `context_from` (chain job A's
  last output into B's prompt), `workdir` (loads that dir's AGENTS/CLAUDE
  files), `timezone` pin, `grace_minutes`, `catch_up`, multi-platform delivery.
- **Accounting invariants** (`cron/AGENTS.md`): tick advances `next_run_at`
  BEFORE dispatch (at-most-once across a crash) and stamps `pending_slot`;
  a scan finding the stamp with a dead owner restores the instant ONCE
  (`cron/occurrences.py`); executions ledger blocks double-fire; never drop a
  slot silently. Grace window = half the period clamped 120s-2h; recurring
  jobs get ONE catch-up by default; one-shots 120s then skipped unless
  `catch_up`.
- **Idle watchdog** on cron agent sessions: hard-interrupt at 600s IDLE (not
  wall-clock) so a stalled session can't monopolize the scheduler but a
  long-active job is never cut; scripts bounded separately (3600s).
- **Headless ticks refuse, never spawn** (`scheduler_gateway_gate.py`): agent
  jobs run only when a gateway answers ready. Same policy as approvals.
- Per-home tick lock `<home>/cron/.tick.lock`; ONE ticker thread iterates all
  served profiles sequentially under a profile scope (never N threads);
  in-flight state keyed `(home key, job id)` because two profiles can both run
  `daily-brief`; parallel pool per profile (`cron.max_parallel_jobs`).
- Cron sessions are their own session (`skip_memory=False` — memory providers
  run); eligible deliveries may mirror/seed the reply-facing conversation.
- **Job suggestions**: `cron/suggestions.py`, `suggestion_catalog.py`,
  `routine_offer.py`, `blueprint_catalog.py` + `skill_blueprints.py` — the agent
  proactively proposes automations ("want me to run this weekly?").
- **Kanban** (multi-agent work queue, `cron/AGENTS.md` §Kanban +
  `hermes_cli/kanban*.py` + `tools/kanban_tools.py`): durable SQLite board;
  dispatcher loop (60s default) reclaims stale claims (worker liveness =
  pid + start-time fingerprint, never bare PID), promotes ready tasks,
  atomically claims and spawns worker clients that submit to the assignee's
  gateway. Board = hard isolation boundary (worker env is an ALLOWLIST —
  never the launch profile's `.env`); `kanban.failure_limit` consecutive
  failures auto-block; typed exit codes 78 (credential revoked, sticky block)
  and 75 (rate limit, requeue free) come from the turn's `failure_reason`,
  never error text.

## 7. Gateway / channels

- Adapters live as platform plugins `plugins/platforms/<name>/` (telegram,
  discord, slack, whatsapp, whatsapp_cloud, signal, irc, matrix, line,
  google_chat, teams, email, sms, ntfy, mattermost, simplex, bluebubbles, a2a,
  raft, photon, buzz) over `gateway/platforms/base.py`; the base folder keeps
  the HTTP ingress (webhook*, api_server* = OpenAI-compatible HTTP surface).
- **Two-guards rule**: while an agent runs, inbound messages pass (1)
  `platforms/base.py::_handle_message_while_active` (recognized commands
  dispatched inline, others to the authority's durable FIFO) and (2)
  `run_busy.py::_busy_slash_route` (mid-run commands need `busy_policy="dispatch"`
  + `_PLAIN_COMMANDS`, default reject).
- **Streaming delivery contract** (stream-is-the-message adapters, e.g.
  Slack): (1) draft frames are prefix-stable; (2) only the consumer declares
  the final via `finish(final_text)`; (3) interim sends carry
  `metadata["_interim_send"]`; (4) reconcile by `edit_message`, never plain
  send. Contract-tested in `tests/gateway/test_stream_final_contract.py`.
- **RoutingIdentity** (`gateway/session_identity.py::resolve_identity`):
  resolved ONCE per inbound event, frozen, pinned to the source; intake adapter
  (who received) vs delivery adapter (who answers) are distinct; identity
  survives restarts via `sessions.transport_profile`. Token locks prevent two
  profiles sharing one bot credential.
- Relay architecture (`gateway/relay/`) for shared-credential fronting;
  hosted rooms (`gateway/hosted_room*.py`) for multi-agent rooms with a lead
  peer, replicas, execution policy and task input; **user_device** bridge
  (`tools/user_device/` + `gateway/user_device_bridge.py`): binding, descriptor,
  dispatch, machines, transfer — desktop/mobile device attachment to the host.
- Voice: `speech/` (TTS providers incl. ElevenLabs voices + streaming TTS,
  transcription providers, realtime voice `gateway/voice_realtime/`,
  `agent/voice_turn_route.py`), `gateway/run_inbound_transcription.py` for
  voice-memo transcription inbound.
- `/login` pairing flow (paired-DM only, drains OAuth, binds provider account);
  gateway restart/drain choreography (`gateway/restart*.py`, `drain_control.py`,
  `scale_to_zero.py`), systemd integration (`systemd_notify.py`,
  `systemd_scope.py`), cgroup cleanup, `status.py` stamps code version for
  fleet verification.

## 8. Terminal backends & process registry

- Table-driven (`terminal_backends/backends.py`): **local, docker, ssh, modal,
  managed modal, daytona, vercel_sandbox, device, plugin** (Singularity via
  plugin). `_reject(reason)` records the human-readable reason for a failed
  requirements check — surfaced by `hermes doctor` so users learn WHY the
  terminal tool is missing.
- Docker knobs (`_CONTAINER_KEYS`): cpu/memory/disk, persistent filesystem,
  volumes, forward_env, run_as_host_user, network, shm, shared container key,
  orphan reaper, image pinning, snap compat. Egress/mount guards
  (`docker_egress.py`, `docker_mount_guard.py`, `docker_ownership.py`).
- SSH: persistent connections, file sync (`ssh_sync_files`), env passthrough,
  allow-empty-user; PTY query responder (`pty_query_responder.py`).
- Daytona/Modal = serverless persistence (environment hibernates when idle,
  wakes on demand); Vercel Sandbox with runtime/image pins.
- **Process registry** (`terminal_backends/process_registry*.py`): background
  processes with watchers, heartbeats (one daemon timer thread for ALL
  sessions), stdin handoff, wait policies, checkpointing; teardown signals the
  parent first, waits `daemon_term_grace_seconds`, then TERMs the snapshotted
  survivors and KILLs the rest (never SIGTERM a browser's zygote before the
  parent — exit 0 becomes SIGTRAP).
- **One env builder for every spawn**
  (`terminal_backends/local.py::build_subprocess_env` +
  `served_profile_child_env(target_home=)`, `env_passthrough.py`): terminal,
  execute_code, delegation child, ACP and MCP stdio children all get their
  environment from the same seam; a child acting for a served profile drops
  launch-profile `.env` residue and gets the target home's secrets only.
- `terminal_scope.py`, `sudo.py`/`sudo_askpass.py` (elevated ops with askpass),
  `hermes_dir_acl.py` (0600/0700 dir ACLs), `hermes_startup_watchdog.py`.

## 9. Secrets, redaction, vault

- `.env` is secrets-only; profile-scoped secret scope
  (`agent/secret_scope.py::get_secret`) FAILS CLOSED under multiplexing
  (`UnscopedSecretError`) — `os.environ` holds only the launch profile's values.
- Credential pools (`agent/credential_pool/`, `credential_pool_*.py`): pooled
  API keys with rotation, model cooldowns, bound refresh; `agent/credential_persistence.py`.
- **Vault** (`agent/vault_store.py`): encrypted-at-rest (Fernet) browser
  autofill store for `login` / `payment` / `address` kinds; the model sees only
  opaque handles + metadata, values resolved server-side by the browser fill
  path — never in tool results, logs or the session DB. Key in OS keychain
  (`vault_keychain.py`, opt-in; `hermes vault key migrate`).
- Redaction suite (`agent/redact*.py`, 20+ modules): egress, headers, db URLs,
  connection strings, partial keys, phone numbers, discord invites, hermes home
  paths, structured payloads, spaced configs, zhipu tokens. `security.redact_secrets`
  governs LOCAL logs; what LEAVES the agent (chat platforms, memory providers,
  cron delivery) is redacted even when that flag is off.
- Log hygiene: no user content at INFO+ (gateway `AGENTS.md` HX017) — log
  lengths, ids, `hash_for_log(chat_id)`.

## 10. Approvals & permission model

- `approval/gate.py` is the facade: per-session approvals, YOLO sets, permanent
  allowlist per profile home, gateway queues, denial breaker.
- Detection: `approval/detection/patterns.py` (dangerous + hardline patterns,
  sudo-stdin guard), `approval/detection/remote_vcs.py` (remote-writes like
  `git push --force`), `approval/threat_patterns.py`, `approval/tool_policy.py`.
- Floors before any prompt: hardline block, user deny rule, permanent allowlist
  match, sudo-stdin block (`approval/floors.py`).
- **Smart approvals** (`approval/smart.py`): a guardian LLM verdicts ambiguous
  commands; **denial breaker** — after 3 consecutive guardian denials
  (configurable) the deny message escalates to a hard-stop instruction,
  changing only tool-result text (prompt-cache-invariant), capped at 256
  sessions.
- Expiring pre-approved rules (`approval/expired_rules.py`, `preapproved.py`,
  `approval/allowlist_file.py` with rollback); provenance on every grant
  (`approval/provenance.py`); approval cards render in chat
  (`approval/schedule_card.py` for cron consent, `slash_confirm.py`);
  write-approval for file writes (`tools/write_approval.py`).
- Unattended surfaces (cron, headless, E2E) REFUSE rather than prompt.
- `HERMES_YOLO_MODE` is FROZEN at import — an env read per call would let any
  skill in the process bypass every approval (prompt-injection escalation).
- Batch approvals (`agent/terminal_approval_batch.py`, `tools/approval_wrappers.py`).

## 11. Model routing

- Provider plugins `plugins/model-providers/` + `agent/provider_registry.py`;
  `agent/models_dev.py` pulls model metadata (context lengths, capabilities)
  from models.dev; adapters for Anthropic (incl. thinking policy + replay),
  Vertex, Bedrock (service tiers), Azure identity, Codex/Responses API,
  LM Studio, llama.cpp; `providers/base.py` `ProviderProfile` ABC.
- **Auxiliary side-LLM routing** (`agent/auxiliary_client.py`): every non-main
  task (curator, vision, titles, compression, guardian) resolves through
  `_resolve_auto_route` with per-task pins under `auxiliary:` in config.yaml
  (provider/model/base_url/reasoning_effort); all attempts funnel through
  `_relay_*` seams emitting `pre/post_auxiliary_call` hooks; fallback chain +
  cooldown after stream stalls; rate-limit backoff; key rotation.
- `hermes model` switching, `/model` picker, `/fast` fast-mode
  (`agent/fast_mode.py`, `tuning.py` service tiers), `agent/reasoning_*`
  (effort promotion, carriers, summaries, timeouts), MoA (mixture-of-agents
  alternation + accounting), usage accounting (`usage_pricing.py`,
  `account_usage*.py`, `billing_*.py` links to Nous Portal, credits tracker).
- Prompt-cache discipline as a ROUTING rule: byte-stable system prompt;
  model/route changes defer to next session (`--now` opt-in); compression is
  the only sanctioned mid-conversation cache break.

## 12. MCP support

- Client in `tools/mcp/`: `manager.py` (per-profile MCPManager, discovery with
  bounded concurrency), `transport.py` (stdio/SSE/HTTP), `models.py`
  (MCPRuntimeStore, per-caller policy keys), `connection.py`, `runtime.py`
  (lifecycle loop), `events.py`, `elicitation.py` (+ `mcp_elicitation_form.py`
  forms), `auth/` + `mcp_oauth.py` (OAuth), `structured_output.py`,
  `lost_reply.py`, `call_failures.py`.
- **Policy** (`tools/mcp/policy.py`): fail-closed trust gating (per-profile
  trust records — a secondary profile never adopts the launch profile's trust
  for a same-named server), approval formatting through the approval gate,
  **retry-safety classification** (`PRE_DISPATCH / SAFE_READ_ONLY /
  UNSAFE_NO_REPLAY` — an untrusted server's tools are never read-only), and a
  **circuit breaker** per server.
- MAKOS-relevant: `hermes mcp serve` — the agent ITSELF acts as an MCP server
  exposing its tools (`plugins/AGENTS.md` left-core note), and
  `tools/mcp_tool_agent.py` + `webhook_mcp_events.py` push MCP events to chat.

## 13. Sandbox & tool design (the footprint ladder)

- **Footprint ladder** (root `AGENTS.md`) — decide where a capability lives:
  extend existing code → CLI command + skill → service-gated tool (`check_fn`
  answers reachability/opt-in, TTL-cached per profile) → plugin (may bundle an
  MCP server) → new core tool (only if fundamental). Core tools are sent on
  EVERY API call, so the bar is high.
- Registry: `tools/registry.py` (register at import, `check_fn` availability,
  `handle_function_call` dispatch, error wrapping; all handlers return JSON
  except the multimodal envelope `{"_multimodal": True, content:[…],
  text_summary}`); toolsets `tools/toolsets.py`; per-platform toolset selection
  (`hermes tools enable kanban --platform telegram`).
- Inline agent-level tools intercepted before dispatch
  (`agent/inline_tool_executors.py::_RAW_INLINE_TOOL_EXECUTORS` — todo_list,
  memory).
- Tool-result discipline: output limits (`tools/tool_result_storage.py`,
  `tool_output_limits.py` — split or send a file, never cut), web result cache,
  `web_tools_extract/rescue/truncate`, URL safety (`utils/url_safety.py`
  SSRF-safe client), path security (`tools/path_security.py`), website policy.
- Browser runtime (`browser/` + `tools/browser_*`): CDP-driven `browser_exec`;
  endpoint chain operator env > live override > `::local` sidecar > cloud
  provider (fallback marked) > local; **real-profile browser only with explicit
  consent** (`browser.use_real_profile`), fresh packaged Chromium otherwise
  (Lightpanda only if configured); one browser per cache key with
  `--remote-debugging-port=0`; every launch recorded (pid + start time +
  user-data-dir argv token) in a 0700 dir so a later process reaps a crashed
  owner's browser; dialog supervisor, frames, capture, sandbox session.
- Code execution: persistent kernels (`tools/code_kernel.py`, remote kernels),
  keyed `<parent-owner>::child::<child-session-id>` for delegated children with
  LRU cap; `code_execution_env.py` builds env through the one env builder.
- `execute_code`/RPC: Python scripts call tools via RPC
  (`tools/code_execution_rpc.py`) collapsing multi-step pipelines into
  zero-context-cost turns.
- Bot Desktop (`bots/desktop/`): per-profile headless Xfce over Xvnc/RFB viewed
  in the app; `lease.py` arbitrates agent-vs-human screen control;
  `rfb_filter.py` is a byte-level input gate on the WebSocket bridge; idle
  watcher keeps a screen from running until reboot after a gateway dies
  (launcher self-check loop). This is the strongest "device runtime" pattern in
  the repo.

## 14. Architecture controls MAKOS should take

| # | Control | Take | Disposition |
|---|---|---|---|
| A1 | Protocol-defined persistence + assembly seam + contract tests (in-memory reference) | storage behind Protocols with typed errors; ban raw DB access outside the seam | ADAPT (HUMAIN session store refactor) |
| A2 | FTS5 session search with lineage dedupe + 5 read modes, hidden subagent/tool sessions | lexical recall first, LLM summarization only after | ADOPT_PATTERN (sessions) |
| A3 | Revisioned TodoStore surviving compression as a synthetic user row with stable header/footer | plans that survive context compaction | ADAPT (runtime) |
| A4 | Curator lifecycle: usage ledger, archive-never-delete, pin/lock, LLM consolidation off by default via side-LLM | skill hygiene without destructive churn | ADOPT_PATTERN (skills) |
| A5 | Skills hub: multi-source + provenance + lock + revocation + SSRF-guarded fetch | safe third-party skill installs (ClawHub!) | ADAPT (skills) |
| A6 | Delegation roles from depth (leaf/orchestrator), background completion units, heartbeat events, output_schema validation that never discards results, process handoff | subagent correctness contract | ADOPT_PATTERN (fleet/subagents) |
| A7 | Cron: advance-before-dispatch + pending_slot stamps + executions ledger + one-catch-up grace + IDLE watchdog (not wall-clock) + headless-refuses | mission scheduling that never double-fires or silently drops slots | ADAPT (scheduling) |
| A8 | Cron job shape: file-only pre-run scripts, context_from chaining, workdir context, timezone pin, model pin, multi-channel delivery, job suggestions/blueprints | the "mission" data model | ADOPT_PATTERN (scheduling) |
| A9 | Kanban: durable board, dispatcher in gateway, worker env allowlist, typed exit-code semantics (78/75), stale-claim reclaim via pid+start-time | multi-agent mission queue | ADAPT (missions, later) |
| A10 | Gateway two-guards busy routing + streaming finality contract (prefix-stable, consumer-declared final, interim metadata, edit-not-send) | channel correctness for MAKOS chat surfaces | ADOPT_PATTERN (future gateway) |
| A11 | RoutingIdentity resolved once per event, intake vs delivery adapter, persisted transport_profile | multi-tenant/multi-agent routing without re-derivation | ADOPT_PATTERN |
| A12 | Terminal backend table + `_reject(reason)` surfaced to doctor + one env builder for every child spawn + parent-first teardown | device runtime foundations | ADOPT_PATTERN (device runtime, defer) |
| A13 | Process registry: background + heartbeat via ONE timer thread + handoff + orphan accounting | long-running mission processes | ADAPT (missions) |
| A14 | Approval stack: floors → allowlists with expiry/provenance → guardian LLM with denial breaker → refuse on unattended; YOLO frozen at import | consent model for HUMAIN tools | ADAPT (HUMAIN tools) |
| A15 | Secret scopes fail-closed under multi-profile; egress redaction independent of log-redaction setting; vault with opaque handles; credential pools with rotation | security spine | ADOPT_PATTERN (core/security) |
| A16 | Auxiliary side-LLM router with per-task pins, hooks, fallback chain + cooldown | one cheap-model lane for titles/summaries/guardian/compression | ADAPT (core/llm) |
| A17 | MCP: per-profile trust records, retry-safety classes, circuit breaker, elicitation forms, OAuth; agent as MCP server | MAKOS MCP host upgrade | ADAPT (core/mcp-host) |
| A18 | Footprint ladder + check_fn reachability gating + toolset-level surface gating (session source, not env) | tool governance discipline | ADOPT_PATTERN (tools) |
| A19 | Prefix-stable system prompt / prompt-cache sanctity; compression as the ONLY sanctioned break; mid-conversation state via user rows and tool results | cost control | ADOPT_PATTERN (runtime) |
| A20 | Bot Desktop: leased headless desktop with byte-level input filter + idle self-reap | device runtime GUI lane | DEFER (device runtime) |
| A21 | Insights engine over the session DB (tokens/cost/tools/skills with honest 4dp sub-cent labels) | observability for missions | ADAPT (observability) |
| A22 | Periodic scheduler: one process-wide timer thread for ALL periodic callbacks | no thread-per-timer sprawl | ADOPT_PATTERN |
| A23 | i18n layers (plugin packs → user overlay → bundled) with flat dotted keys | agent UI localization | DEFER |
| A24 | Trajectory compression + batch runner (research lane) | training-data generation | EXCLUDE (not product) |
| A25 | Nous Portal billing/credits integration | vendor-specific billing | EXCLUDE |
| A26 | models.dev metadata + `hermes model` switcher with per-session pins | model registry enrichment | ADAPT (core/llm) |

## 15. What the HUMAIN port already has vs. gaps (quick ledger)

- Have: reasoning loop with budget, tool catalog + traces, sessions + events,
  skills (seed + digest), memory nudges + autonomous skill creation, soul.
- Missing (priority order): scheduling (A7/A8), approval stack (A14), auxiliary
  routing (A16), FTS recall (A2), delegation contract details (A6), MCP depth
  (A17), terminal/process registry (A12/A13), secrets spine (A15), compression
  as sanctioned cache break (A19), insights (A21), gateway/channels (A10/A11).

## 16. Licensing notes (summary)

- MIT; clean-room pattern adoption OK; no verbatim code into MAKOS.
- MUST NOT reuse the upstream Google Cloud OAuth client ID — register MAKOS's
  own for any Google-backed capability (explicit notice in `LICENSE`).
- Bundled optional skills may carry their own licenses — check
  `optional-skills/<cat>/<skill>/SKILL.md` frontmatter before mirroring any
  skill content; re-author rather than copy.
- `SOUL.md` (repo persona) and prompt text are content, not code — do not copy
  phrasing; HUMAIN's soul is already distinct.
