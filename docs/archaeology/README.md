# MARZ AI - Archaeological Survey (Phase 0-A)

> This dossier documents the surgical study of the four origin repositories that
> were merged into MARZ AI on the MAKOS kernel. Each section maps the origin
> code (studied from `vendor/` clones) to its MARZ destination. WorkAny is
> proprietary - its features were reconstructed from open references per the
> merger mandate.

## Merged Repository Inventory

| Repo | License | Planes contributed | Cloned at |
|------|---------|--------------------|-----------|
| eosphoros-ai/DB-GPT | MIT | Mercury (Data) - full AWEL + text-to-SQL + skills + connectors | `vendor/db-gpt` |
| Mintplex-Labs/anything-llm | MIT | Venus (Knowledge) - chunker + embedder + RAG + workspace isolation | `vendor/anything-llm` |
| TaskingAI/TaskingAI | Open source | Core (Orchestration) - assistant engine + memory + model service + auth | `vendor/taskingai` |
| workany.ai | Proprietary | Mars (Action) - reconstructed from Claude Computer-Use / OSWorld / Playwright patterns | - |

See the per-repo dossiers:

- [`db-gpt-analysis.md`](./db-gpt-analysis.md) - Mercury DNA extraction
- [`anything-llm-analysis.md`](./anything-llm-analysis.md) - Venus DNA extraction
- [`taskingai-analysis.md`](./taskingai-analysis.md) - Core DNA extraction
- [`workany-analysis.md`](./workany-analysis.md) - Mars reconstruction map

## The Four Hearts (extracted to `src/lib/makos/`)

1. **Mercury heart** - DB-GPT's `chat_db/auto_execute` text-to-SQL pipeline
   (schema introspection → 6-constraint prompt → JSON response contract →
   guarded execution → display-type chart selection). Ported to
   `src/lib/makos/mercury/{sql-generator,connectors,sql-guard,analytics}.ts`.

2. **Venus heart** - AnythingLLM's RAG pipeline (TextSplitter chunking with
   metadata headers → embedding → hybrid similarity search → fillSourceWindow
   backfill → context compression → query-mode refusal). Ported to
   `src/lib/makos/venus/{chunker,embedder,vectorstore,retrieval,ingestion}.ts`.

3. **Mars heart** - WorkAny's perception-action loop, reconstructed:
   jailed filesystem + guarded sandbox + browser lane + document/website
   generation + VLM perception. Ported to `src/lib/makos/mars/*.ts`.

4. **Core heart** - TaskingAI's orchestration (assistant conversations,
   memory trim policies, model routing with fallbacks + usage metering,
   JWT/RBAC) fused with MARZ's two-stage intent router, cross-plane
   hippocampus, workflow state machine and MCP host. Ported to
   `src/lib/makos/core/*.ts`.

## The Mesh (Phase 6)

All six bidirectional edges are live and observable in the System Observatory:
`mercury→venus` (auto-ingest), `venus→mercury` (live-data enrichment),
`mercury→mars` (auto-save), `mars→mercury` (file→datasource promotion),
`venus→mars` (SOP→actions), `mars→venus` (artifact ingestion).

## Unified Schema (Phase 1)

22 Prisma models merge the origin data models - see `prisma/schema.prisma`
for the per-table origin mapping comments (AnythingLLM `workspaces/documents/
document_vectors/threads`, TaskingAI `assistants/chats/messages/tools/
retrievals/actions/tokens`, DB-GPT `dbgpt_datasource/dbgpt_awel/dbgpt_skill`,
plus new MARZ tables `MemoryEntry/Artifact/AuditLog/WorkflowRun/ActionRecord`).
