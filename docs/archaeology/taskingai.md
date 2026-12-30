# Archaeology Report - Assistant / Tool / Model-Provider Abstraction Patterns

**MAKOS Archaeology Task A-2 · Study target: "TaskingAI" (local clone at `references/TaskingAI`)**
**Study lens: assistant lifecycle, stateful/stateless chat, model/provider abstraction, tools/plugins, retrieval records, file storage, maintenance status.**
All source paths are relative to the repo root. No code was copied, findings are pattern-level only.

---

## 1. System Architecture Map

### 1.1 Process topology (4 deployables - a "BaaS for agents" monorepo)

| Service | Path | Stack | Role |
|---|---|---|---|
| **Backend** | `backend/` | Python 3.8+, **FastAPI/async**, Postgres (+pgvector) + Redis, S3-or-volume object storage | Console API (`MODE=web`) *and* production API (`MODE=api`), the same codebase, selected by `PURPOSE` env (`backend/app/config.py`) |
| **Inference** | `inference/` | Python FastAPI microservice | Provider implementations for `chat_completion`, `text_embedding`, `rerank` (`inference/providers/*/…`), each provider shipping **YAML resources** (`provider.yml`, `models/*.yml`, `i18n/en.yml`, icon) |
| **Plugin** | `plugin/` | Python FastAPI microservice | Plugin "bundles" (tool packs): `plugin/bundles/<id>/bundle.py` + `resources/bundle_schema.yml` (credentials schema, i18n, icon) + per-plugin `plugin_schema.yml` and `plugin.py` |
| **Frontend (console)** | `frontend/` | React + TypeScript + Vite | Management console: dashboard, assistants, models, tools/plugins/actions, collections/records/chunks, playground, API keys |

Wiring (from `backend/app/config.py`, `routes/__init__.py`, `fastapi_app.py`):
- Backend calls inference via `TASKINGAI_INFERENCE_URL` and plugin via `TASKINGAI_PLUGIN_URL`, object storage via `OBJECT_STORAGE_TYPE` (`s3`/volume) with `S3_*` env or `PATH_TO_VOLUME`.
- Postgres pool + Redis (chat locks) come from the in-repo framework **`tkhelper`** (`backend/tkhelper/database/{postgres,redis,boto3}`) - a mini in-repo "entity framework": `ModelEntity` base class + generic postgres ops (`tkhelper/database/postgres/ops/{create,get,list,update,delete}.py`) + AES encryption utils (`tkhelper/encryption`).
- Auth: console = admin user with JWT (login/refresh/register in `database_ops/auth/admin/`), API mode = API-key auth (`models/auth/apikey.py`, `routes/auth/apikey.py`).

### 1.2 Data model (`backend/app/models/`)

- **Assistant** (`models/assistant/assistant.py`): `model_id`, `system_prompt_template: List[str]` (multi-segment template with `{{variables}}`), `memory: AssistantMemory`, `tools: List[ToolRef]`, `retrievals: List[RetrievalRef]`, `retrieval_configs: RetrievalConfig`, `metadata`. Assistant = declarative composition of model + memory + tools + retrievals. Nothing else.
- **Memory** (`models/assistant/memory/assistant_memory.py`): types `zero | naive | message_window` (`max_messages` ≤1024, `max_tokens` ≤8192), chat memory is materialized per Chat (`models/assistant/memory/chat_memory.py`).
- **Chat** (`models/assistant/chat.py`): `(assistant_id, chat_id)` PK, `memory` snapshot, Redis lock for concurrent generation. **Message** (`models/assistant/message.py`): role, `MessageContent{text}`, `num_tokens`, plus **`MessageGenerationLog`** - structured per-message generation logs (`session_id`, `event_id`, `event`, `event_step`, `content`).
- **Tool layer** (`models/tool/`): `ToolRef{type: action|plugin, id}`, `Action` = an **OpenAPI-3.1-defined HTTP tool** (method, url, path/query/body param schemas, auth, auto-generated `function_def`), `BundleInstance` = an installed plugin bundle with **encrypted credentials** (`encrypted_credentials` AES + `display_credentials` masked copy), `Plugin` = one function inside a bundle.
- **Retrieval** (`models/retrieval/`): `Collection` (capacity, `embedding_model_id`, `embedding_size`, `num_chunks`, status, **one chunk table per collection: `c1_{collection_id}`**), `Record` (typed `text | file | web`, `status`, `num_chunks`, content JSON w/ `file_id`/`url`), `Chunk`, `RetrievalConfig{top_k, max_tokens, score_threshold, method, function_description, rerank_model_id}`, `RetrievalMethod{function_call | user_message | memory}`, `RetrievalResult{ref{collection→record→chunk}, content}` - **full provenance chain in every result**. Text splitters: `token` or `separator` modes with title prepending (`models/retrieval/text_splitter/`).
- **Model layer** (`models/model/`): `Provider` (id, `credentials_schema` JSON-schema, icon, model_types), `ModelSchema` (catalog entries, types `chat_completion | text_embedding | rerank | wildcard`, per-model `properties`), `Model` = user-instantiated model instance with `encrypted_credentials`, optional custom-host / wildcard models.
- **File/Image** (`models/file/`): uploads with `purpose` (e.g. `record_file`), stored via S3 or volume.

### 1.3 API surface (`backend/app/routes/`)

- Console (`/api/v1` when `PURPOSE=web`): manage, auth (admin+apikey), model schemas, tool actions, tool plugins/bundle instances, retrieval chunk query, raw inference endpoints (chat_completion/text_embedding/rerank), assistant generation, file/image upload, UI helpers (sample code, assistant/collection enrichment), plus **auto-generated CRUD** (`routes/auto/*.py`: assistant, chat, message, collection, record, chunk, action, bundle_instance, model, apikey) - generated from entity metadata with uniform response schemas.
- Production API (`/v1` when `PURPOSE=api`): the same core minus console-only routes, **plus OpenAI-compatible endpoints** (`routes/openai/chat_completion.py`, `text_embedding.py`).
- No webhooks, no scheduling - this is a control-plane + inference-plane BaaS, not an ops product.

### 1.4 Generation pipeline (the MAKOS-relevant core loop)

```
POST /assistant/generation (stateful: chat_id | stateless: raw messages)
  → Session.prepare()  (backend/app/services/assistant/generation/session.py)
      • build system prompt from template + {{variables}} (generation/utils.py)
      • load memory (zero/naive/message_window) → chat_memory_messages
      • attach tools → chat_completion_functions (OpenAI function schema)
      • retrieval: method = user_message → pre-retrieve now;
                   method = function_call → retrieval exposed AS a tool
  → loop:
      • chat_completion / stream_chat_completion (services/inference/chat_completion.py)
        → HTTP to inference service: {model_schema_id, provider_model_id, messages,
          encrypted_credentials, properties, configs, functions, stream}
      • if function_calls: run tools (server-side: action HTTP call or plugin-service
        call w/ encrypted creds) or RETURN user functions to the caller (stateless mode);
        enforce max_tool_use_count (5) per tool
  → stateful: create assistant Message w/ generation logs; chat.unlock() (Redis)
  → response: usage tokens accumulated across rounds
```

Four concrete session classes: `stateful_normal_session.py`, `stateful_stream_session.py`, `stateless_normal_session.py`, `stateless_stream_session.py` - the state matrix is the pattern.

### 1.5 Retrieval pipeline (Super RAG relevant)

- Ingest: `services/retrieval/content_loader/` (pdf, docx, html, markdown, txt, **web**) → text splitter (token/separator) → `embed_documents` (batch, `input_type=document`) → insert into per-collection HNSW-indexed chunk table.
- Query: `services/retrieval/chunk.py` - embed query (`input_type=query`) → per-collection SQL with cosine distance (`1 - (embedding <=> $1)`) and **tuned `hnsw.ef_search`** based on capacity/num_chunks/embedding_size (`database_ops/retrieval/chunk/utils.py get_ef_search`) → optional **cross-collection rerank** via rerank model (fetches `top_k*2` when reranking a single collection, then re-orders) → `heapq.merge` across collections → apply `score_threshold` and `max_tokens` budget.
- All collections in one assistant retrieval must share the same embedding model (validated at assistant-save *and* query time).

---

## 2. Architecture Controls MAKOS Should Take

| # | Control (source) | Disposition | Why / how it lands in MAKOS |
|---|---|---|---|
| 1 | **Assistant as declarative composition** - model + memory + tools + retrievals + retrieval_configs in one entity (`models/assistant/assistant.py`) | **ADOPT_PATTERN** | This is the cleanest assistant definition shape found, MAKOS assistants should be exactly this kind of serializable spec object. |
| 2 | **Stateless vs stateful × normal vs stream session matrix** (`services/assistant/generation/*_session.py`) | **ADOPT_PATTERN** | Four explicit session classes over one abstract `Session.prepare/inference/use_tool` core, MAKOS should mirror this split rather than if/else-ing streaming. |
| 3 | **Memory as a typed policy** (`zero | naive | message_window{max_messages,max_tokens}`) - memory is a field of the assistant, materialized per chat | **ADAPT** | Simple, predictable memory contract, fits the MAKOS memory plane, extend with vector/summary memory later. |
| 4 | **System prompt templates with `{{variables}}` + per-request substitution** (`generation/utils.py build_system_prompt`) | **ADOPT_PATTERN** | Lets the same assistant be reused across contexts, variables injected per call. |
| 5 | **Message generation logs** - every retrieval/tool/inference event recorded per message with session/event ids (`models/assistant/message.py`, `generation/log.py`) | **ADOPT_PATTERN** | This is provenance + observability in one structure, MAKOS should log every agent round this way. |
| 6 | **Retrieval method enum** `function_call | user_message | memory` + `function_description` steering text (`models/retrieval/retrieval.py`) | **ADAPT** | Elegant control over *when* RAG runs (always vs LLM-decided), MAKOS Super RAG should expose the same tri-state. |
| 7 | **Retrieval result ref chain collection→record→chunk** (`RetrievalResult.ref`) | **ADOPT_PATTERN** | Citation-ready provenance by construction - every context slice knows its origin. |
| 8 | **Retrieval budget knobs** `top_k`, `max_tokens`, `score_threshold`, `rerank_model_id` per assistant (`RetrievalConfig`) | **ADAPT** | Per-assistant retrieval tuning beats per-workspace-only tuning. |
| 9 | **Per-collection chunk tables + HNSW + dynamic `ef_search`** (`models/retrieval/collection.py get_chunk_table_name`, `database_ops/retrieval/chunk/`) | **ADAPT** | Scaling recipe for Postgres-native Super RAG: isolated tables per corpus, index tuning computed from size - great fit for MAKOS on pgvector. |
| 10 | **Cross-collection merge + rerank pipeline** (`services/retrieval/chunk.py`) | **ADAPT** | Multi-corpus assistants (Venus planes) need exactly this merge/rerank behavior. |
| 11 | **Provider/model catalog as data, not code** - YAML `provider.yml` + per-model YAML + credentials JSON-schema + i18n + icons (`inference/providers/*/resources/`) | **ADOPT_PATTERN** | The single best pattern in this repo for the MAKOS model layer: adding providers = adding data files, UI renders from schemas. |
| 12 | **Wildcard model schemas** (`models/wildcard.yml` per provider) for custom/any model ids | **ADAPT** | Escape hatch for BYO-models on a known provider. |
| 13 | **Model instances with encrypted credentials + custom-host support** (`models/model/model.py`) | **ADAPT** | Per-tenant model credentials encrypted with a single AES key, custom-host for private endpoints. |
| 14 | **Inference as an isolated microservice** (`inference/`, called over HTTP with encrypted creds in payload) | **ADAPT** | Clean seam: MAKOS can run its provider adapters as an internal service or library - but keep the seam. |
| 15 | **Actions = OpenAPI-3.1-defined HTTP tools with auto-generated function defs** (`models/tool/action.py`) | **ADOPT_PATTERN** | Turns "connect any REST API as an agent tool" into a schema problem, excellent for MAKOS tool registry. |
| 16 | **Plugin bundles: grouped tools + credentials schema + i18n, installed as instances with encrypted creds** (`plugin/bundles/*`, `models/tool/bundle_instance.py`) | **ADAPT** | Take the bundle→plugins→instance model for the MAKOS tool/skill registry (with MCP as wire format where possible). |
| 17 | **Client-side function calling** (stateless mode returns user-defined function calls to the caller) (`stateless_normal_session.py filter_user_function_calls`) | **ADAPT** | Lets embedding apps keep logic client-side - a genuine BaaS differentiator worth copying for MAKOS API. |
| 18 | **Tool-use guardrail: `max_tool_use_count` per tool per session** (`generation/session.py`) | **ADOPT_PATTERN** | Trivial loop-breaker every agent runtime needs. |
| 19 | **Chat-level Redis lock** (`chat.lock()` / `unlock()`) | **ADAPT** | Prevents interleaved generations corrupting memory. |
| 20 | **Auto-generated CRUD from entity metadata** (`routes/auto/*.py`, `tkhelper` ops) | **ADAPT** | Cuts controller boilerplate for the MAKOS control plane, keep the uniform response envelope idea. |
| 21 | **OpenAI-compatible surface in API mode** (`routes/openai/`) | **ADAPT** | Drop-in familiarity for developers, MAKOS API should offer the same two faces. |
| 22 | **Dual mode: console vs API from one codebase** (`config.py PURPOSE`) | **ADAPT** | One deployable, two audiences - matches MAKOS product+console split. |
| 23 | **File storage abstraction (S3 or volume) with purpose-tagged uploads** (`config.py`, `models/file/`) | **ADAPT** | Purpose enum (`record_file`…) ties uploads to their pipeline role. |
| 24 | **Content loaders per format incl. web** (`services/retrieval/content_loader/`) | **ADAPT** | Slim, uniform loader interface for Super RAG ingestion (MAKOS needs more formats). |
| 25 | **Console playground + per-endpoint sample-code generation** (`frontend/src/components/playground`, `routes/ui/sample_code.py`) | **DEFER** | Great DX, post-MVP for MAKOS. |
| 26 | **Python/FastAPI stack itself** | **EXCLUDE** | MAKOS is TypeScript/Next.js - patterns only, zero runtime reuse. |

---

## 3. Maintenance Status (spec requirement - verified from the clone)

- **Last commit on master: `f0092d6` "chore: update plugin version", dated 2024-10-31** (the clone is a depth-1 snapshot of that HEAD, `git log`/`git rev-list --count` confirm a single shallow commit).
- Frozen release tags visible in the clone: `inference-v0.2.20`, `plugin-v0.2.13` - service versions pinned at Oct 2024.
- No branches beyond master, no post-2024 artifacts anywhere in the tree (all provider model catalogs reference 2024-era models, e.g. `claude-3-*`, `gemini-1.5-*`, `gpt-3.5/4`).
- Conclusion: **the open-source repo has been dormant since 31 Oct 2024 (~14+ months as of this study) - effectively unmaintained.** Implication for MAKOS: treat as *pattern donor only*, do not build on its APIs, SDKs, or Docker images, assume no security patches (its pinned FastAPI/dependency versions age poorly).

## 4. Risks / Licensing

- **License: Apache 2.0** (`LICENSE`) - permissive, including patent grant. Pattern reuse is fine, MAKOS rule (no verbatim copying, no upstream names) still applies.
- The `routes/auto/*` files carry generated-code headers, if we ever re-derive their approach, re-implement, don't lift.
- Security posture: single `AES_ENCRYPTION_KEY` for all credentials and credentials-in-payload between services - MAKOS should keep credential decryption **inside** the provider adapter boundary rather than passing ciphertext across HTTP.
- Redis is optional (`REDIS_URL` not required) - chat locking degrades without it, MAKOS should treat locking as required in stateful chats.
- Python-2-style pitfalls are absent, code is clean, typed (Pydantic), and consistently layered - good reference quality despite dormancy.

## 5. Feature Inventory

See `inventory-knowledge-assistant.csv`, rows `TA-001` … `TA-032` (32 features).
