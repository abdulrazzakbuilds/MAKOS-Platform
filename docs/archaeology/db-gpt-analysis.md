# Archaeology: DB-GPT → Mercury (Data Plane)

Origin: `vendor/db-gpt` (MIT) · studied at HEAD of master (packages/ monorepo).

## Repository cartography
- Entry: `packages/dbgpt-app/src/dbgpt_app/` — scenes, serve modules
- Core modules studied (extracted via `git show` from blobless clone):
  - `packages/dbgpt-app/src/dbgpt_app/scene/chat_db/auto_execute/prompt.py` — THE text-to-SQL prompt
  - `packages/dbgpt-app/src/dbgpt_app/scene/chat_db/auto_execute/out_parser.py`
  - `packages/dbgpt-core/src/dbgpt/core/awel/` — DAG workflow engine
  - `packages/dbgpt-core/src/dbgpt/datasource/` — connector suite
  - `packages/dbgpt-core/src/dbgpt/rag/` — their RAG layer (merged INTO Venus, per DNA map)
- 7-layer stack: Runtime → Training → Protocol(AWEL) → Core(SMMF/RAG/Agents) → Service → Application → Visualization

## Primary journey traced: "NL question → SQL → execution → chart"
1. Schema introspection: table names, columns, types, PKs, row counts
2. Prompt assembly (verbatim template studied):
   - "You are a database expert." scene define
   - db_name + table_info blocks
   - 6 constraints: grammatical {dialect} sql · top_k limit · tables-only (no fabrication) ·
     table/column relationship care · correctness+performance · display_type selection
   - RESPONSE_FORMAT_SIMPLE = {thoughts, direct_response, sql, display_type}
   - PROMPT_TEMPERATURE = 0.5
3. Output parse → sql extracted (or direct_response when no SQL needed)
4. Guarded execution (their read-only enforcement + sqlparse validation)
5. Result → display_type rendering (Table/Bar/Line/Pie…)

## MARZ port destinations (src/lib/makos/mercury/)
| Origin | MARZ | Fidelity notes |
|--------|------|----------------|
| auto_execute prompt.py | sql-generator.ts | Verbatim 6-constraint EN template, RESPONSE_FORMAT_SIMPLE, temperature 0.5, display types, fenced/bare SQL fallback extraction |
| dbgpt_datasource | connectors.ts | Connector interface (schemaInfo + query); SQLite via better-sqlite3 readonly; CSV/JSON virtual tables with type inference |
| sqlparse read-only guard | sql-guard.ts | Comment-stripping, literal-stripping, multi-statement rejection, DML/DDL keyword wall, existing-LIMIT respect + row cap |
| core/awel DAG | awel.ts | Kahn toposort, 9 operator kinds (input/llm/sql/transform/branch/join/rag/output/webhook), {{nodeId}} context templating, branch label routing, per-node retry with backoff, skip propagation |
| dbgpt_skill | skills.ts | Declarative definitions (prompt + params schema), 7 builtin skills seeded, usage tracking, upsert registry |
| chat_dashboard | analytics.ts | Chart spec builder with dimension/measure auto-detection, display-type mapping, MD/CSV export |
| SMMF model abstraction | core/llm-proxy.ts (merged with TaskingAI) | Unified routing + fallbacks |
| chat_execution sandbox | mars/sandbox.ts (merged with WorkAny mandate) | Guarded execution |

## Deliberate upgrades (documented deviations)
- MiniSQL engine (minisql.ts) — full lexer→parser→AST→executor for virtual
  tables (WHERE/GROUP BY/HAVING/ORDER BY/LIMIT, aggregates, LIKE/IN, scalar
  funcs) so NL analytics works over CSV/JSON without a live DB.
- Connector pool (LRU, capacity 20) mirroring their connection management.
