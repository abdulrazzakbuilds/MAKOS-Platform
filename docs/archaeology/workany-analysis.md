# Archaeology: WorkAny → Mars (Action Plane) — Reconstruction Map

WorkAny is a commercial proprietary product. Per the master merger mandate
(§4.3 of the DNA map), its capabilities were RECONSTRUCTED from open
references: Anthropic's Claude Computer-Use demo patterns, the OSWorld
benchmark's desktop-agent semantics, Playwright browser automation, and
PyAutoGUI-style action primitives.

## Feature reconstruction ledger (WorkAny public feature set → MARZ)

| WorkAny feature | Open reference studied | MARZ implementation |
|-----------------|------------------------|----------------------|
| Natural language commands | Claude Computer-Use agent loop | Core intent router → ExecutionPlan |
| Document generation | — | mars/docgen.ts (LLM report/document generation → jailed workspace + artifact) |
| Website generation | — | mars/docgen.ts SITE_PROMPT (single-file HTML, warm dark theme, responsive, a11y) |
| File organization | — | mars/filesystem.ts organizeFolder (extension+keyword taxonomy, collision-safe renaming) |
| Live artifact preview | — | Action Deck Generate tab (iframe srcDoc preview for sites, markdown reader for docs) |
| Sandbox execution | DB-GPT chat_execution | mars/sandbox.ts (static danger scan, 18 shadowed globals, strict mode, 5s watchdog, safe stdlib) |
| Screenshot perception | Claude Computer-Use vision loop | mars/perception.ts (VLM element detection JSON contract + action planner) |
| Browser automation | Playwright navigate/click semantics | mars/browser.ts (navigate → structured state; clickLink resolution; readContent for ingestion) |
| Desktop app control | PyAutoGUI primitives | Represented in the perception-action loop contract (perceive → planNextAction); server sandbox has no display, so GUI interaction is exposed through the action ledger + planner |
| MCP integration | MCP spec | core/mcp-host.ts — MARZ is BOTH host (10 tools) and consumer (page_reader function) |
| Custom skills | — | Skill Forge (declarative skills, incl. SOP Compiler for procedure → executable actions) |
| Multi-provider LLM | — | core/llm-proxy.ts (z-ai SDK with fallback chain) |

## Mars safety mandate (from the master prompt §7.2)
- Filesystem jailed to `storage/mars-workspace/` with structural path-traversal
  rejection (`resolveInJair` prefix check — escapes are impossible)
- 5MB per-file caps, magic-byte rejection of binaries in the text lane
- Sandbox: no network (fetch/WebSocket/XMLHttpRequest denied + shadowed), no
  process/fs/eval/Function constructor, hard timeout wall
- Every action ledgered to ActionRecord (input/output/duration/status)
