# Upstream Study Report A — Governed Data-Agent Platform (Core)

> MAKOS archaeology task A-1 · Study target: local clone at `references/DB-GPT`
> Purpose: extract ARCHITECTURE and FEATURE knowledge for MAKOS (Mercury data plane, Super RAG, agents, missions, evaluation harness). No code is copied verbatim; upstream names never appear in the product.

---

## 1. System Architecture Map

### 1.1 Repository layout (monorepo with 7 Python packages + Next.js web)

| Path | Role |
|---|---|
| `packages/dbgpt-core/` | The framework kernel. Contains `src/dbgpt/core/` (AWEL workflow engine + `interface/` LLM/RAG/prompt/evaluation abstractions) and sibling top-level packages `src/dbgpt/agent/` (agent framework), `src/dbgpt/datasource/`, `src/dbgpt/rag/`, `src/dbgpt/storage/`, `src/dbgpt/model/` (model serving cluster + proxy), `src/dbgpt/vis/` (visualization protocol), `src/dbgpt/observability/`, `src/dbgpt/util/` (tracer, executor, config) |
| `packages/dbgpt-serve/` | 20+ vertical "Serve" modules, each a self-contained FastAPI service: `semantic`, `evaluate`, `flow`, `prompt`, `datasource`, `rag`, `agent`, `scheduled_task`, `observability`, `connector`, `feedback`, `report`, `financial_analysis`, `model`, `conversation`, `file`, `plugins`, `dbgpts`, `libro`, `session_file`, `core` |
| `packages/dbgpt-app/` | Application layer: server entry, chat scenes, OpenAPI v1/v2 routers, component initialization, builtin skills/examples, `agent_harness/` |
| `packages/dbgpt-ext/` | Extensions: 20+ database connectors, RAG operators/splitters/retrievers, vector/graph/full-text stores, knowledge-source connectors (Feishu, Yuque, RSS) |
| `packages/dbgpt-client/` | Thin Python SDK (client for datasource, flow, knowledge, evaluation, app) |
| `packages/dbgpt-sandbox/` | Sandboxed code execution for agents (docker images, runner) |
| `web/` | Next.js frontend — pages: `chat`, `construct` (flow canvas), `dashboards`, `knowledge`, `evaluation`, `models_evaluation`, `observability`, `taskflow`, `financial-analysis`, `share`, `mobile` |
| `skills/` | Agent skill packs (SKILL.md format): dashboard-builder, excel-analyzer, csv-data-analyzer, sql-data-analysis, financial-report-analyzer, business-report, agent-browser, skill-creator |

### 1.2 Entry point and runtime boot sequence

- **Server entry**: `packages/dbgpt-app/src/dbgpt_app/dbgpt_server.py`
  - `create_app(...)` (FastAPI) → `SystemApp(app)` **DI container** → `mount_routers(app)` → `mount_static_files` → `initialize_components(param, system_app)`.
  - Routers mounted (lines ~56-93): `/api` chat v1/v2, editor, feedback, GptsApp (agent apps), App v2, python upload, examples, **AgenticData**, **Dashboards**, **Semantic**, Knowledge v1, RecommendQuestion.
- **Boot sequence** in `packages/dbgpt-app/src/dbgpt_app/component_configs.py::initialize_components`:
  1. `DefaultExecutorFactory` + `DefaultScheduler` + model `controller` + `ConnectorManager` + RAG `StorageManager` registered into `SystemApp`.
  2. Agent hub plugin loader + `multi_agents` registered.
  3. Embedding + rerank models initialized; model cache (memory/disk, `initialize_cache`).
  4. `_initialize_awel(system_app, awel_dirs)` — loads persisted DAG definitions from directories.
  5. `_initialize_resource_manager(system_app)` — agent resource registry: `DatasourceResource`, `KnowledgeSpaceRetrieverResource`, `PluginToolPack`, `GptAppResource`, web search/fetch, host tools, `MCPSSEToolPack`, skill resource type.
  6. `_initialize_agent(system_app)` — agent framework init.
  7. `register_serve_apps(...)` — every Serve module self-registers its API prefix + DAO + migrations.
  8. Prompt templates + benchmark data + connector manager initialization.

### 1.3 The "Serve module" pattern (the key structural control)

Every domain in `packages/dbgpt-serve/src/dbgpt_serve/<domain>/` follows an identical template:
```
<domain>/
  api/        # FastAPI endpoints + pydantic schemas
  models/     # SQLAlchemy entities + BaseDao subclasses
  service/    # business logic
  config.py   # ServeConfig (table name, api prefix)
  serve.py    # Serve class: registers router, runs migrations, inits service
  dependencies.py
  tests/
```
This gives uniform CRUD + lifecycle (init/start/stop) per vertical and a shared `BaseDao`/`BaseService`/`BaseServe` trio. **This is the single most reusable structural pattern for MAKOS Mercury.**

### 1.4 Core runtime loops

1. **AWEL DAG loop** (`packages/dbgpt-core/src/dbgpt/core/awel/`):
   - `dag/base.py`: `DAG` (context manager, `__rshift__` wiring, node registration), `DAGNode`, `DependencyMixin`, `DAGContext`, `DAGVariables` (per-run key/value propagation), `DAGLifecycle` (on_build/on_start/on_finish/call with retry).
   - `operators/base.py`: `BaseOperator` (metaclass auto-registers operator classes) + `WorkflowRunner`; `common_operator.py`: `MapOperator`, `JoinOperator`, `BranchOperator`, `BranchJoinOperator`, `InputOperator`, `TriggerOperator`, `ReduceStreamOperator`; `stream_operator.py`: `StreamifyAbsOperator`, `UnstreamifyAbsOperator`, `TransformStreamAbsOperator` (async-generator streaming between nodes).
   - `task/base.py`: `InputSource`, `TaskContext`, function/iterator/stream task sources.
   - `dag/dag_manager.py` + `dag/loader.py`: DAG persistence + loading from definition dirs.
   - `flow/base.py`, `flow_factory.py`, `ui.py`: **flow view spec** — each operator class carries UI metadata (`ViewParameter`, `ViewTags`, ResourceMetadata) so the visual canvas (`web/pages/construct`) can serialize/deserialize and the server can rebuild real DAGs from JSON.
2. **Chat scene loop** (`packages/dbgpt-app/src/dbgpt_app/scene/base_chat.py` + subclasses): `BaseChat` = config-driven prompt template (jinja) → `generate_input_values()` (RAG/schema retrieval into template vars) → LLM stream → `do_action(prompt_response)` (e.g., execute SQL, render charts) → **vis protocol** rendering (`dbgpt/vis/`) → streaming SSE to web.
3. **Multi-agent loop** (`packages/dbgpt-core/src/dbgpt/agent/`):
   - `Agent` ABC (`agent/core/agent.py`): `send`/`receive`/`generate_reply`/`thinking`/`review`/`act`/`verify` lifecycle; `AgentMessage` dataclass protocol (content, rounds, action_report, review_info, current_goal, resource_info); `AgentContext` (max_chat_round=100, max_retry_round=10, **parallel tool execution switch, error classification switch, native function-calling switch, multi-layer context management with token warning/error thresholds**).
   - `plan/team_auto_plan.py`: `AutoPlanChatManager` — planner agent produces `GptsPlan` rows (subtask, agent, **rely** = comma-separated dependency task numbers); `select_speaker()` uses LLM to pick next agent or honors pre-allocation; `process_rely_message()` replays upstream task results as chat history.
   - `plan/awel/team_awel_layout.py`: **AWELTeamContext** — a whole multi-agent team is itself a persisted DAG; agents wrapped as `AWELAgentOperator` nodes (`agent_operator.py`), so workflows orchestrate agents and agents can call workflows (`GptAppResource`).
   - Memory: `agent/core/memory/` (conversation memory + GptsPlans memory), DBs in `dbgpt_serve/agent/db/` (gpts_app, gpts_conversations, gpts_messages, gpts_plans).
4. **Agent app chat loop** (`dbgpt_serve/agent/app/gpts_server.py`, `agent/chat/`): GptsApp records (`team_mode`: `single_agent` | `auto_plan` | `awel_layout`, `chat_scene`, `language`, `prompt_template`, `icon`, user recent apps, collections/publish) → run through the matching manager → messages/plans persisted → observability spans per round.

### 1.5 Key source file index (relative paths)

| Concern | File |
|---|---|
| Read-only SQL guard | `packages/dbgpt-serve/src/dbgpt_serve/evaluate/service/benchmark/sql_guard.py` (`validate_read_only_sql`, `_iter_top_level`) |
| Semantic layer (6 layers) | `packages/dbgpt-serve/src/dbgpt_serve/semantic/models.py` (SemDatasource/Table/Column/Entry/Metric/MetricVersion/Relation/Example/Rule/PublishLog entities), `semantic/publisher.py`, `semantic/annotator.py`, `semantic/metric_miner.py`, `semantic/join_discovery.py`, `semantic/llm_bridge.py`, `semantic/sync.py` |
| Text-to-SQL chat scene | `packages/dbgpt-app/src/dbgpt_app/scene/chat_db/auto_execute/chat.py` (`ChatWithDbAutoExecute`, schema retrieval via `DBSummaryClient`) |
| Dashboard chat scene | `packages/dbgpt-app/src/dbgpt_app/scene/chat_dashboard/chat.py` + `data_loader.py`, `template/report/dashboard.json`, `data_preparation/report_schma.py` (`ChartData`, `ReportData`) |
| Excel analysis scene | `packages/dbgpt-app/src/dbgpt_app/scene/chat_data/chat_excel/` |
| Schema linking operators | `packages/dbgpt-ext/src/dbgpt_ext/rag/schemalinker/schema_linking.py`, `rag/operators/schema_linking.py`, `rag/operators/db_schema.py`, `rag/assembler/db_schema.py`, `rag/retriever/db_schema.py`, `rag/summary/rdbms_db_summary.py` |
| Connector manager | `packages/dbgpt-serve/src/dbgpt_serve/datasource/manages/connector_manager.py` (TTL cache + per-ds creation locks) |
| Connectors | `packages/dbgpt-ext/src/dbgpt_ext/datasource/rdbms/conn_*.py` (mysql, postgresql, sqlite, duckdb, clickhouse, doris, hive, mssql, oracle, vertica, oceanbase, openGauss, gaussdb, maxcompute, starrocks), `datasource/conn_spark.py`, `conn_neo4j.py`, `conn_tugraph.py`, `redis.py` |
| Benchmark service | `packages/dbgpt-serve/src/dbgpt_serve/evaluate/service/service.py`, `service/benchmark/benchmark_service.py`, `user_input_execute_service.py`, `data_compare_service.py`, `task/benchmark_agent_task.py`, `task/benchmark_llm_task.py`, `ext/excel_file_parse.py`, `ext/falcon_file_parse.py` |
| Evaluation abstractions | `packages/dbgpt-core/src/dbgpt/core/interface/evaluation.py` (`EvaluationMetric`, `BaseEvaluationResult`, cosine-similarity metric, evaluator pipeline over InputSource) |
| Flow persistence | `packages/dbgpt-serve/src/dbgpt_serve/flow/models/models.py` (`ServeEntity`: uid/label/state/editable + `VariablesEntity`), `flow/api/generation.py`, `flow/templates/` |
| Prompt management | `packages/dbgpt-serve/src/dbgpt_serve/prompt/` (models, `api/schemas.py` with `PromptVerifyInput`, `PromptDebugInput`, `PromptType`) |
| Agent resource registry | `packages/dbgpt-core/src/dbgpt/agent/resource/base.py`, `resource/tool.py`, `manage.py`; MCP: `dbgpt_serve/agent/resource/mcp.py` (`MCPSSEToolPack`) |
| Skills | `packages/dbgpt-core/src/dbgpt/agent/skill/` (`SkillBuilder`, `SkillManager`, loader, middleware) + repo `skills/*/SKILL.md` |
| Agent hub / plugin center | `packages/dbgpt-serve/src/dbgpt_serve/agent/hub/plugin_hub.py`, `dbgpts/hub/`, `dbgpts/my/` |
| Vis protocol | `packages/dbgpt-core/src/dbgpt/vis/base.py` + `vis/tags/vis_chart.py`, `vis_dashboard.py`, `vis_agent_plans.py`, `vis_agent_messages.py`, `vis_code.py`, `vis_report_generation.py`, `vis_anomaly_detection.py`, `vis_volatility_analysis.py`, `vis_app_link.py`, `vis_plugin.py`, `vis_api_response.py`, `vis_gpts_execution.py`, `vis_thinking.py` |
| Knowledge spaces | `packages/dbgpt-serve/src/dbgpt_serve/rag/models/models.py`, `document_db.py`, `chunk_db.py`, `wiki_db.py` (page/revision/task + `WikiVersionConflictError`), `code_graph_db.py` |
| Scheduled tasks | `packages/dbgpt-serve/src/dbgpt_serve/scheduled_task/models/scheduled_task_model.py` (`ScheduledTaskEntity` + cron), `scheduled_run_model.py` |
| Observability | `packages/dbgpt-core/src/dbgpt/observability/` (span store, capability, default provider) + `util/tracer` |
| Model serving | `packages/dbgpt-core/src/dbgpt/model/cluster/` (controller/worker), `model/proxy/` (LiteLLM proxy, `models_dev_catalog.json`, data privacy), `model/llm/llama_cpp/`, `model/adapter/` |
| Domain agents | `packages/dbgpt-serve/src/dbgpt_serve/agent/agents/expand/` (intent_recognition_agent, anomaly_detection_agent, volatility_analysis_agent, metric_info_agent, report_generation_agent, app_link_assisant_agent) |
| Sandbox | `packages/dbgpt-sandbox/src/dbgpt_sandbox/sandbox/` |
| App harness (Pi) | `packages/dbgpt-app/src/dbgpt_app/agent_harness/pi/` (runner.py, events.py, tool_bridge.py, rpc_client.py) |

---

## 2. Key Architecture Controls (what MAKOS should take)

| # | Control | Upstream source | What it is | MAKOS disposition |
|---|---|---|---|---|
| 1 | **Read-only SQL guard** | `dbgpt_serve/evaluate/service/benchmark/sql_guard.py` | Comment/quote-aware top-level tokenizer; first keyword must be SELECT/WITH; write-keyword blocklist (INSERT/UPDATE/DELETE/ATTACH/PRAGMA/…); `REPLACE INTO` pair check; stacked-statement rejection after `;` | **ADOPT_PATTERN** — reimplement in TS for Mercury query execution; the doc-comment enumerates real exploit paths (ATTACH persistence, WITH…INSERT) — treat it as the security spec |
| 2 | **Six-layer semantic stack** | `dbgpt_serve/semantic/models.py` | L0 datasource registration → L1 table/column snapshots (whitelist/sensitive flags) → L2 semantic entries (synonyms, definitions, draft/published states) → L3 metrics + versioned "caliber" payloads → L4 join graph (fk/inferred/manual + usage_count/confidence) → L5 verified Q→SQL examples → L6 guardrail rules; publish log with chunk ids for rollback | **ADOPT_PATTERN** — Mercury's semantic layer data model; meta DB is source of truth, vector index is derived |
| 3 | **Schema-linking retrieval (schema RAG)** | `chat_db/auto_execute/chat.py`, `dbgpt_ext/rag/schemalinker/`, `db_summary_client` | DB schema summarized and embedded into a knowledge space; user question retrieves top-k table docs into the prompt; fallback to full `table_simple_info` with token truncation (`schema_max_tokens`) | **ADOPT_PATTERN** — core Mercury text-to-SQL input builder |
| 4 | **Connector cache with anti-stampede locks** | `datasource/manages/connector_manager.py` | 30-min TTL cache of constructed connectors; per-ds lock so only one cold reflection runs; masked-password storage (`MASKED_PASSWORD`) | **ADOPT_PATTERN** — TS driver/pool manager in Mercury |
| 5 | **Serve module pattern** | every `dbgpt_serve/<domain>/` | api/models/service/config/serve/dependencies/tests with `BaseDao`/`BaseService`/`BaseServe` and uniform registration | **ADOPT_PATTERN** — MAKOS service registry layout (TS modules with entity+repo+route+config) |
| 6 | **AWEL DAG operator algebra** | `core/awel/` | Typed operators (Map/Join/Branch/Input/Trigger/Streamify) with `>>` wiring, DAGVariables per-run, persisted + reloadable workflows, stream-first | **ADAPT** — TS workflow engine for missions; keep operator taxonomy and stream ops, drop the Python metaclass registration |
| 7 | **Flow view-spec ↔ runtime duality** | `core/awel/flow/base.py`, `flow_factory.py`; `dbgpt_serve/flow/models` | Operators declare UI metadata; visual canvas JSON persists (uid/label/state/editable/variables) and is rebuilt into real DAGs; `editable` flag separates system vs user flows | **ADAPT** — mission canvas persistence format in MAKOS |
| 8 | **GptsApp app registry** | `dbgpt_serve/agent/db/gpts_app.py` | team_mode (single_agent / auto_plan / awel_layout), prompt_template binding, language, icon, user collections, recent apps, recommend questions | **ADAPT** — MAKOS "data apps" concept ( Mercury mission types) |
| 9 | **Auto-plan team manager** | `agent/core/plan/team_auto_plan.py`, `planner_agent.py`, `memory/gpts/plans` | Planner emits subtasks with `rely` dependency list; speaker selection by LLM or pre-allocation; plan rows persisted and replayable | **ADOPT_PATTERN** — missions execution graph + speaker selection in MAKOS agents |
| 10 | **Agent message & context protocol** | `agent/core/agent.py` | AgentMessage (action_report, review_info, current_goal, rounds, resource_info); AgentContext round/retry caps, context token thresholds (warn 0.70 / err 0.90), parallel tool execution, error classification, native function-calling toggles | **ADOPT_PATTERN** — MAKOS agent runtime message envelope |
| 11 | **Agent resource registry + tool packs** | `agent/resource/base.py`, `tool.py`, `manage.py`; `agent/resource/mcp.py` | Resources typed (Tool/Knowledge/Datasource/App/Skill/Code); `PluginToolPack`, `MCPSSEToolPack` (MCP over SSE), host tools, web tools; initialized centrally then attached per agent | **ADAPT** — MAKOS tool registry (TS), MCP client pattern especially |
| 12 | **SKILL.md pack format** | `agent/skill/`, repo `skills/` | Skill = metadata + prompt template + required tools + required knowledge + actions + config; loader + manager; skills become agent resources | **ADAPT** — MAKOS mission skill packs (TS reimplementation of the manifest, not the loader code) |
| 13 | **Vis protocol (LLM→UI tags)** | `vis/` | LLM/tool output serialized as fenced ```` ```vis-<tag> {json} ```` blocks; each tag has prompt-side description + display params; web renders tag→component (chart, dashboard, agent plans, code, report, thinking) | **ADAPT** — Mercury card protocol: strict schema tags rendered by MAKOS UI |
| 14 | **Benchmark harness** | `dbgpt_serve/evaluate/` | Round-based runs; inputs parsed from Excel/Falcon files; agent vs LLM mode; standard-file comparison; LLM-as-judge `DataCompareService`; results persisted in `benchmark_db`; SQL timeout env (`BENCHMARK_SQL_TIMEOUT`) | **ADOPT_PATTERN** — MAKOS evaluation harness core (rounds + baseline compare + judge + read-only execution) |
| 15 | **Evaluation metric abstractions** | `core/interface/evaluation.py` | `EvaluationMetric.compute(prediction, contexts, query)` → scored, passing result; cosine-similarity builtin; evaluator streams over InputSource datasets | **ADAPT** — harness metric interface in TS |
| 16 | **Prompt template service with verify/debug** | `dbgpt_serve/prompt/` | CRUD + `PromptVerifyInput`/`PromptDebugInput` endpoints, PromptType enum, template adapter to storage | **ADAPT** — MAKOS prompt library with dry-run |
| 17 | **Knowledge space + wiki revisions** | `dbgpt_serve/rag/models/` | Space → document → chunk metadata; wiki pages with revision entities, task queue, optimistic-lock `WikiVersionConflictError` | **ADAPT** — Super RAG document model; versioned wiki is a strong pattern for knowledge governance |
| 18 | **Scheduled tasks + runs** | `dbgpt_serve/scheduled_task/` | cron entity + run history table | **ADAPT** — mission scheduling |
| 19 | **Observability span store** | `dbgpt/observability/`, `util/tracer` | Root tracer, `@trace` decorator, span store + serve API | **ADAPT** — per-mission trace collection |
| 20 | **Multi-agent over workflow (AWEL team layout)** | `agent/core/plan/awel/` | Team = DAG; agent-as-operator; `AWELTeamContext` links GptsApp to flow instance | **DEFER** — powerful but MAKOS should first ship single-agent + plan mode |
| 21 | **Model serving cluster (controller/worker)** | `model/cluster/` | Multi-worker model serving with controller registry, LiteLLM proxy + catalog | **EXCLUDE** — MAKOS uses provider SDKs, not self-hosted serving |
| 22 | **Sandbox code execution** | `packages/dbgpt-sandbox/` | Docker-based code runner for data agents | **DEFER** — later phase for Mercury notebook actions |
| 23 | **Connector marketplace (dbgpts hub)** | `dbgpt_serve/agent/hub/plugin_hub.py`, `dbgpts/` | Downloadable agent/operator/resource packs with hub + installed instances | **DEFER** — plugin marketplace is post-MVP |

---

## 3. Feature Inventory Highlights (full list in `inventory-db-gpt.csv`)

Governed data plane: multi-database connections (20+ engines), read-only guarded SQL execution, schema linking, DB summary vectorization, semantic annotations/metrics/joins/examples/rules with publish workflow, dashboard generation from chat, chart rendering protocol, excel/csv analysis, multi-turn DB chat, professional QA mode.

Agents & missions: single agent, auto-plan team, AWEL workflow layout apps, agent hub/plugins, MCP tools, skill packs, scheduled tasks, recommend questions, user proxy approval, app collections/publish, share links, observability.

Ops: prompt management with debug, flow canvas + variables, evaluation benchmark rounds with LLM judge, model evaluation pages, feedback capture, financial report artifact pipeline (topic coverage, comparison, revisions, PDF export), knowledge wiki, code graph retrieval.

---

## 4. Risks & Licensing

- **License**: `LICENSE` file at repo root is **MIT License, Copyright (c) 2023 magic.chen**. Confirmed by reading the file directly (permissive: use/copy/modify/sublicense permitted with attribution).
- Both packages (`dbgpt-core`, `dbgpt-serve`) inherit the repo MIT license; no GPL/Copyleft dependency in the studied subsystems (verify independently if pulling optional extras like some vector stores).
- **MAKOS policy is stricter than the license requires**: pattern-only reuse, reimplement in TypeScript, never copy code or prompt text verbatim, and never mention the upstream project in product surfaces. The MIT notice obligation is satisfied trivially, but internal docs should keep this provenance record.
- Trademark: the product name and logos are project marks — must not appear in MAKOS.
- One security-relevant artifact: `sql_guard.py`'s docstring documents real exploitation paths; when reimplementing, port the *threat model*, not just the keyword list, and add engine-specific checks per target DB (the upstream guard is SQLite-specific).
