# Archaeology Report - Knowledge Workspace / Document Lifecycle Patterns

**MAKOS Archaeology Task A-2 · Study target: "anything-llm" (local clone at `references/anything-llm`)**
**Study lens: knowledge workspace + document lifecycle (ingestion → chunk → embed → retrieve → cite), workspace scoping, chat/agent loops.**
All source paths below are relative to the repo root. No code was copied, findings are pattern-level only.

---

## 1. System Architecture Map

### 1.1 Process topology (3 deployables, 1 shared storage dir)

| Process | Entry point | Framework | Role |
|---|---|---|---|
| **Server** (API + UI host) | `server/index.js` | Express + `@mintplex-labs/express-ws` (WebSockets in non-SSL mode), body limit 500 MB | Auth, workspaces, chat orchestration, agent runs, admin, developer API |
| **Collector** | `collector/index.js` | Standalone Express on its own port, 3 GB body limit | Document parsing/conversion microservice (`/process`, `/parse`, `/process-link`, `/util/get-link`, plus `/ext/*` connectors) |
| **Frontend** | `frontend/` | React (Vite) SPA served by the server in prod | Console UI |

- Server↔Collector communication is **HTTP with an HMAC payload-integrity middleware** (`collector/middleware/verifyIntegrity.js`), a shared `comKey` (`server/utils/comKey/index.js`, `collector/utils/comKey/`) signs requests, so the collector never trusts the network blindly.
- Persistence: **Prisma over SQLite by default** (`server/prisma/schema.prisma`, `DATABASE_URL` overridable), document source-of-truth is **JSON files on disk** (`server/storage/documents`, via `server/utils/DocumentManager/index.js`), vectors live in a pluggable vector DB.
- Background work: `server/utils/BackgroundWorkers/index.js` + job scripts in `server/jobs/` (watched-doc sync, memory extraction, scheduled job runner, telegram handler, cleanup jobs, lance optimization).

### 1.2 Data model (Prisma, `server/prisma/schema.prisma`)

Core entities and the lifecycle they encode:

- `workspaces` - the **tenant-like knowledge boundary**: name/slug (slug doubles as vector namespace), `openAiPrompt` (system prompt), `similarityThreshold` (default 0.25), `topN` (default 4), `chatMode` (`chat`|`query`|`automatic`), `vectorSearchMode` (`default`|`rerank`), `queryRefusalResponse`, per-workspace `chatProvider/chatModel` + `agentProvider/agentModel`, `messageHistoryOverflow` (`compact`|`prune`), `router_id`.
- `workspace_documents` - doc row per workspace: `docId`, `docpath` (relative path to the stored JSON), `pinned`, `watched`, `metadata`.
- `document_vectors` - **SQL-side mapping table `docId ↔ vectorId`** so vector data can live in any vector DB while the relational DB stays the source of truth for deletion/sync.
- `document_sync_queues` + `document_sync_executions` - re-sync schedule (`staleAfterMs` default 7 days) + run history for "watched" documents.
- `workspace_threads`, `workspace_chats`, `workspace_chat_summaries` - threads, messages (with `feedbackScore`, `memoryProcessed`), and **compaction summaries** (summary + `lastChatId` + `markerChatId` + token counts).
- `workspace_users` (membership join), `users`, `roles` (custom roles, `permissions` JSON), `invites`, `recovery_codes`, `password_reset_tokens`.
- `memories` - user+workspace scoped memory with `scope` (`workspace`|`global`) and `lastUsedAt`.
- `embed_configs` + `embed_chats` - externally embeddable chat widgets with their own chat log.
- `model_routers` + `model_router_rules` - rule-based model routing (priority, conditions, fallback, cooldown).
- `scheduled_jobs` + `scheduled_job_runs` - cron agent jobs with run traces and unread markers.
- `workspace_parsed_files` - parse-only attachments (files parsed for a chat but *not* embedded into the workspace).
- Supporting: `api_keys` (with `scope`+`scopeConfig`), `system_settings`, `system_prompt_variables`, `prompt_history`, `event_logs`, `cache_data`, `slash_command_presets`, `temporary_auth_tokens`, `browser_extension_api_keys`, `desktop_mobile_devices`, `external_communication_connectors`.

### 1.3 Document ingestion pipeline (the MAKOS-relevant core loop)

```
UI upload / data connector
  → server/endpoints/workspaces.js `POST /workspace/:slug/update-embeddings` (adds/deletes)
      → collector POST /process (or /parse for parse-only)
          → collector/processSingleFile/index.js
              → collector/processSingleFile/convert/{asPDF,asDocx,asXlsx,asEPub,asTxt,asImage,asAudio,asMbox,asOfficeMime}.js
              → OCR fallback: collector/utils/OCRLoader
              → audio → text: collector/utils/WhisperProviders
          → returns [{pageContent, token_count_estimate, metadata{title,docAuthor,chunkSource,published,wordCount}}]
      → server persists JSON per doc in storage/documents + row in workspace_documents
      → Document.addDocuments → VectorDb.addDocumentToNamespace (server/utils/vectorDbProviders/<provider>/index.js)
          → server/utils/TextSplitter/index.js (RecursiveCharacterTextSplitter, chunk prefix + header meta)
          → EmbeddingEngine (server/utils/EmbeddingEngines/*) → chunked embed
          → insert vectors under namespace = workspace.slug; record docId↔vectorId in document_vectors
  → query time: server/utils/chats/embed.js + endpoints/chat.js (see §2.2)
```

Data connectors (collector side): `collector/utils/extensions/` - `RepoLoader` (GitHub/GitLab/Gitea), `WebsiteDepth` (crawler), `YoutubeTranscript`, `Confluence`, `DrupalWiki`, `ObsidianVault`, `PaperlessNgx`, plus raw-link scraping in `collector/processLink`.

### 1.4 API surface (server, all under `/api`)

`server/index.js` mounts ~27 endpoint modules: `endpoints/workspaces.js`, `workspaceThreads.js`, `chat.js`, `document.js` (folder/move file mgmt), `system.js`, `admin.js`, `modelRouter.js`, `invite.js`, `embed.js`/`embedManagement.js` (widget), `extensions/`, `experimental/` (live sync, imported agent plugins), `agentWebsocket.js` (WS agent sessions), `agentSkillWhitelist.js`, `agentFileServer.js`, `agentFlows.js`, `mcpServers.js`, `scheduledJobs.js`, `memory.js`, `telegram.js`, `webPush.js`, `mobile/`, `browserExtension.js`, `communityHub.js`, and the developer API under `endpoints/api/` (workspace, document, openai-compatible `api/openai/`, admin, embed, auth, mcpServers, system, userManagement) with scoped API keys (`utils/middleware/apiKeyScopes.js`).

### 1.5 LLM/embedding provider layer

- `server/utils/AiProviders/` - 40+ provider adapters (openAi, anthropic, azureOpenAi, bedrock, gemini, ollama, lmStudio, localAi, openRouter, liteLLM, groq, mistral, xai, …) selected via `server/utils/helpers/index.js` `getLLMProvider`/`getEmbeddingEngine`.
- `server/utils/EmbeddingEngines/` - 15 embedder adapters incl. a native embedder.
- `server/utils/vectorDbProviders/` - 9 stores (lance default, pgvector, chroma, qdrant, weaviate, milvus, zilliz, pinecone, astra) behind a common base class (`vectorDbProviders/base.js`).
- `server/utils/helpers/modelPricing/` - cost/usage accounting per chat.
- Model routing: `server/models/modelRouter.js`, `modelRouterRule.js` + `server/utils/AiProviders/modelRouter/` - rule evaluation (calculated condition rules OR llm-decided), priority ordering, fallback provider/model, cooldown state.

---

## 2. Core Loops (behavioral anatomy)

### 2.1 Workspace-scoped RAG answer loop (`server/utils/chats/embed.js`, mirrored in `endpoints/chat.js`)

1. Resolve LLM connector (+ router metadata) for the workspace, attach abort-on-disconnect (`utils/helpers/abortSignals.js`).
2. `VectorDb.hasNamespace(slug)` / `namespaceCount` - early-exit in `query` mode when the workspace has no data.
3. **Pinned docs first**: `DocumentManager.pinnedDocs()` loads pinned documents into context under a token budget (`maxTokens = LLMConnector.promptWindowLimit()`).
4. `VectorDb.performSimilaritySearch({namespace, input, similarityThreshold, topN, filterIdentifiers, rerank})`.
5. **Citation backfill**: `fillSourceWindow()` (`utils/helpers/chat/index.js`) re-injects sources used earlier in the conversation into context, while only *current-search* sources are surfaced as citations - an explicit anti-"why did it cite that doc?" design comment exists in the source.
6. `chatMode` gate: in `query` mode with empty context → return `workspace.queryRefusalResponse` instead of hallucinating.
7. Stream response chunks with `sources[]` payload, persist to `workspace_chats` with `feedbackScore` support.

### 2.2 Agent loop (`server/utils/agents/`)

- `EphemeralAgentHandler` (`utils/agents/ephemeral.js`, ~950 lines) - one-shot agent runs (API + Telegram), closes after completion, supports multimodal attachments, per-run reasoning-effort, invocation records in `workspace_agent_invocations`.
- WebSocket session handler (`endpoints/agentWebsocket.js` + `utils/agents/index.js`) - long-lived interactive sessions (the `@agent` UX in a workspace).
- Both build on **AIbitat** (`utils/agents/aibitat/index.js`): a channel-based multi-agent framework (`USER_AGENT` ↔ `WORKSPACE_AGENT`) with provider plugins (`aibitat/providers/*` - tooled/untooled/anthropic-tooled helpers, schema dereferencing) and a **plugin registry** (`aibitat/plugins/index.js`): web-browsing, web-scraping, doc-summarizer, chat-history, context-search (+save-memory), rechart, generate-image, sql-agent, filesystem, create-files (pdf/docx/xlsx/pptx/txt), gmail, outlook, google-calendar, request-user-input, create-scheduled-job, model-router-cooldown, websocket, http-socket.
- **Tool reranker** (`aibitat/utils/toolReranker.js`) prunes/reorders the tool list handed to the model.
- **MCP layer** (`utils/MCP/`): MCP client compatibility layer + "hypervisor" for running MCP servers, with identity management, `endpoints/mcpServers.js` manages configured servers, `models/agentSkillWhitelist.js` + `endpoints/agentSkillWhitelist.js` gate which skills which users may invoke.
- **Agent flows** (`utils/agentFlows/` + `endpoints/agentFlows.js`): stored JSON flow graphs with pluggable executors (e.g. `executors/api-call.js`).

### 2.3 History overflow / compaction loop

`utils/chats/compaction/` + `models/workspaceChatSummary.js`: when a conversation exceeds the context window, either **compact** (LLM-summarize older turns into `workspace_chat_summaries`, keep UI rows visible but feed the summary to the LLM) or **prune** (drop oldest), per `workspaces.messageHistoryOverflow`, `/compact` slash command triggers it manually, agents use `utils/agents/historyOverflow.js`.

### 2.4 Maintenance loops (jobs)

`server/jobs/`: `sync-watched-documents.js` (+ queue job) re-crawls/re-embeds watched docs via `document_sync_queues`, `extract-memories.js` mines chat history into `memories`, `run-scheduled-job.js` executes cron agent jobs and stores traces, cleanup jobs for generated files/orphans/TTS audio, `optimize-lancedb.js`.

---

## 3. Architecture Controls MAKOS Should Take

| # | Control (source) | Disposition | Why / how it lands in MAKOS |
|---|---|---|---|
| 1 | **Workspace as knowledge boundary** - slug = vector namespace, per-workspace prompt/model/retrieval knobs (`prisma/schema.prisma`, `models/workspace.js`) | **ADOPT_PATTERN** | This *is* the Venus knowledge plane shape: a workspace is the unit that owns documents, threads, memories, and retrieval config. |
| 2 | **SQL-side `document_vectors` mapping table** (docId↔vectorId) so vectors are disposable, relational DB is truth | **ADOPT_PATTERN** | Lets MAKOS swap/clear/rebuild vector stores without losing document lineage, essential for Super RAG rebuilds. |
| 3 | **Collector as separate parse microservice with HMAC-signed calls** (`collector/index.js`, `middleware/verifyIntegrity.js`, `utils/comKey`) | **ADAPT** | Isolates untrusted parsing (PDF/OCR/ffmpeg) from the core, MAKOS can run the parser as a sandboxed worker with a shared secret. |
| 4 | **Chunk header metadata** - prepend `title/published/source` (incl. `link://` `youtube://` source URIs) to every chunk (`utils/TextSplitter/index.js`) | **ADOPT_PATTERN** | Cheap provenance-in-embedding trick that measurably improves grounded answers, direct fit for Super RAG. |
| 5 | **Chunk size clamped to embedder max** (`TextSplitter.determineMaxChunkSize`) | **ADOPT_PATTERN** | One function, prevents a whole class of embedding failures. |
| 6 | **Citation backfill (`fillSourceWindow`) + "sources ≠ context" split** (`utils/helpers/chat/index.js`, `chats/embed.js`) | **ADOPT_PATTERN** | The most defensible citation UX pattern seen so far: context can include history sources, citations only show current-turn hits. |
| 7 | **Query-mode refusal** (`chatMode`, `queryRefusalResponse`) | **ADAPT** | MAKOS assistants need a "no evidence → refuse" switch with per-assistant refusal copy. |
| 8 | **Pinned documents w/ token budget** (`utils/DocumentManager/index.js`) | **ADAPT** | Maps to per-assistant pinned knowledge, budget against `promptWindowLimit()`. |
| 9 | **Watched-document re-sync queue** (`models/documentSyncQueue.js`, `jobs/sync-watched-documents.js`) | **ADAPT** | Freshness control for Venus: staleness window + execution log per source. |
| 10 | **Permission registry + custom roles** (`utils/permissions/index.js`, `models/role.js`, mirrored client-side) | **ADAPT** | Single frozen registry + tests enforcing route/UI/schema agreement is the right governance shape for MAKOS RBAC. |
| 11 | **Chat compaction summaries** (`utils/chats/compaction/`, `workspace_chat_summaries`) | **ADAPT** | Thread-level memory without vector memory, `compact|prune` strategy per workspace. |
| 12 | **Memory scoping (workspace vs global) + extraction job + injection caps** (`models/memory.js`, `jobs/extract-memories.js`) | **ADAPT** | Limits (20 workspace / 5 global / 5 injected) prevent memory bloat, matches MAKOS memory plane. |
| 13 | **AIbitat channel-based agent framework with plugin registry + tool reranker** (`utils/agents/aibitat/`) | **ADAPT** | Good skeleton for the MAKOS agent runtime, but TS-native reimplementation, keep the plugin-interface shape and reranker idea. |
| 14 | **Ephemeral vs session agent handlers** (`utils/agents/ephemeral.js` vs `endpoints/agentWebsocket.js`) | **ADAPT** | Two lifecycles (one-shot API runs, interactive streams) cover both MAKOS batch and chat agents. |
| 15 | **Model router rules (priority, AND/OR condition sets, fallback, cooldown)** (`models/modelRouter*.js`, `utils/AiProviders/modelRouter/`) | **ADAPT** | Sophisticated but self-contained, take the rule schema idea for MAKOS model routing. |
| 16 | **Scheduled agent jobs with run traces + unread markers** (`models/scheduledJob*.js`, `jobs/run-scheduled-job.js`) | **ADAPT** | Proactive-agent scheduling pattern incl. execution provenance. |
| 17 | **Scoped API keys** (`models/apiKeys.js`, `utils/middleware/apiKeyScopes.js`) | **ADAPT** | Scope + scopeConfig JSON gives fine-grained developer API access. |
| 18 | **Multi-backend vector DB abstraction** (`utils/vectorDbProviders/*` behind `base.js`) | **INTEGRATE_RUNTIME** | MAKOS should standardize on one primary store (pgvector) but keep the adapter interface. |
| 19 | **Embeddable chat widgets** (`models/embedConfig.js`, `endpoints/embed.js`, domain allowlist, per-day/per-session quotas) | **DEFER** | Valuable later for "share an assistant" surfaces, not launch-critical. |
| 20 | **Data connectors suite** (`collector/utils/extensions/*`) | **DEFER (core: GitHub/Git + web crawl = ADAPT)** | Repo + website crawlers are high-value for a coding OS, Confluence/Drupal/Obsidian/Paperless can wait. |
| 21 | **MCP client + hypervisor** (`utils/MCP/`) | **ADAPT** | MCP is becoming the tool interop standard, MAKOS agents should speak it rather than invent a plugin wire format. |
| 22 | **Community hub / imported agent plugins** (`endpoints/communityHub.js`, `utils/agents/imported.js`) | **DEFER** | Ecosystem play, post-MVP. |
| 23 | **Telegram bot, web push, browser extension, mobile pairing** (`utils/telegramBot/`, `endpoints/webPush.js`, etc.) | **EXCLUDE** | Out of MAKOS scope, channel adapters, not architecture. |
| 24 | **TTS/STT (Whisper) + audio ingestion** (`utils/TextToSpeech/`, `collector/utils/WhisperProviders/`) | **DEFER** | Real feature but secondary to the knowledge loop. |

---

## 4. Risks / Licensing

- **License: MIT** (`LICENSE`, © Mintplex Labs Inc.) - permissive, pattern reuse is unproblematic. We still take **patterns, not code** per MAKOS rules, and never mention the upstream in-product.
- SECURITY.md exists, notable hardening patterns worth copying: path-traversal guard `isWithin()` on all document paths (`utils/files`), `workspaceDeletionProtection` middleware (multi-step delete), entity.too.large/malformed-body global error handler, EncryptionManager for stored provider credentials (`utils/EncryptionManager/index.js`).
- SQLite + Prisma default keeps single-binary deploys trivial - relevant to MAKOS local-first posture, hot-path indexes were added in migrations (`20261203120000_add_hot_path_indexes`).
- Complexity risk: the server is large (~27 endpoint modules), MAKOS should not replicate the surface area, only the loops (ingest, retrieve, cite, compact, schedule).
- The `collector` process is stateless and storage-shared - a clean seam MAKOS can reuse for its own parser workers.

## 5. Feature Inventory

See `inventory-knowledge-assistant.csv`, rows `ALLM-001` … `ALLM-040` (40 features).
