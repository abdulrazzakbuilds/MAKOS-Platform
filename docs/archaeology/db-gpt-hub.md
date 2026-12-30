# Upstream Study Report B - Text-to-SQL Benchmark & Fine-Tuning Hub

> MAKOS archaeology task A-1 · Study target: local clone at `references/DB-GPT-Hub`
> Purpose: extract EVALUATION + BENCHMARK concepts for the MAKOS evaluation harness (SQL/agent quality measurement, prompt dataset formats, metrics, LLM-as-judge patterns). No code copied, no upstream names in product.

---

## 1. System Architecture Map

### 1.1 Repository layout

| Path | Role |
|---|---|
| `src/dbgpt-hub-sql/` | The flagship: Text-to-SQL pipeline - data preparation, prompt construction, SFT/LoRA/QLoRA training, batch prediction, evaluation (Spider-style + test-suite + BIRD-style), baseline registry |
| `src/dbgpt-hub-nlu/` | Text-to-NLU: LoRA fine-tuning of Qwen2 for intent classification + NER (token classification) with financial-report dataset |
| `src/dbgpt-hub-gql/` | Text-to-GQL: same pipeline targeting graph query languages (TuGraph Cypher, ISO GQL), grammar-based + execution evaluators |
| `Makefile` | Pipeline orchestration commands |
| `docs/eval_llm_result.md` | Published evaluation result sheets |
| `assets/predict_lora_32_lr_2e4_drop1e1.sql` | Example prediction output artifact |

### 1.2 Package structure (per `dbgpt-hub-sql/dbgpt_hub_sql/`)

```
data_process/    # sql_data_process.py, data_utils.py (1010 lines), sft_dataset.py,
                 # multi_turn_process.py, table_meta_data_processor.py,
                 # specialized_scenario_data_processing.py, connectors/ (mysql/anydb)
configs/          # config.py (paths, SQL_DATA_INFO, prompt templates), data_args.py,
                 # model_args.py, ds_config.json (deepspeed stage2/3)
train/            # sft_train.py, rm_train.py, export_model.py, sft_train_api.py
predict/          # predict.py, predict_api.py
eval/             # evaluation.py (Spider eval), evaluation_bird.py, exec_eval.py,
                 # process_sql.py, parse.py, evaluation_api.py
llm_base/         # chat_model.py, adapter.py, model_trainer.py, load_tokenizer.py, loggings.py
data_generator/   # gpt_generator.py, llm_generator.py, utils.py (COT_PROMPT, FEW_SHOTS_EXAMPLE)
baseline/         # baseline.json, show_result.py, show_result_api.py
dataset_util/     # main.py, db_config.yaml
data/             # eval_data/ (dev.json, tables.json, gold.txt, gold_natsql2sql.txt,
                 #  tables_for_natsql.json, 20k.pkl), dataset_info.json, example_text2sql.json
scripts/          # gen_train_eval_data.sh, train_sft.sh, train_rm.sh, predict_sft.sh, export_merge.sh
```

### 1.3 The core pipeline (main runtime loop)

A four-stage, file-oriented pipeline orchestrated by shell scripts / the Makefile / programmatic API:

1. **Data preparation** - `data_process/sql_data_process.py::ProcessSqlData`:
   - `SQL_DATA_INFO` (in `configs/config.py`) is a **dataset registry**: each entry declares `data_source`, `train_file[]`, `dev_file[]`, `train/dev_tables_file`, `db_id_name`, `output_name`, `is_multiple_turn` - enabling Spider, BIRD, CHASE, CoSQL, SParC, WikiSQL by configuration, not code.
   - `decode_json_file()` builds **schema-linked prompts** from `tables.json`: per-db text serialization ("db contains tables such as… Table X has columns such as… PK is… The A of T1 is the foreign key of B of T2"), including composite primary keys. Multi-turn datasets produce `history` arrays (utterance→SQL pairs).
   - Optional `code_representation` mode: extract `CREATE TABLE` DDL statements from each db's `.sql` schema file as the instruction instead of prose.
   - Zero-shot (`INSTRUCTION_PROMPT`) and one-shot (`INSTRUCTION_ONE_SHOT_PROMPT`, a fully worked example inline) template variants.
   - Output: alpaca-style JSON `{db_id, instruction, input, output, history}`, `data/dataset_info.json` maps dataset name → file + column roles (prompt/query/response/history).
2. **Training** - `train/sft_train.py` + `llm_base/`: HuggingFace `Trainer` + PEFT, LoRA (`lora_target` per model, e.g. `q_proj,v_proj`, `W_pack`, `c_attn`, `query_key_value`) or QLoRA (`quantization_bit 4/8`), DeepSpeed stage2/3 configs, reward-model path (`rm_train.py`, `oaast_rm` pairwise dataset, `VALUE_HEAD_FILE_NAME`), `export_model.py` merges adapter into base weights.
   - `data_process/data_utils.py` is the generic engine: `register_template()` (per-model chat templates: llama2, baichuan2, chatml, intern, xverse, chatglm2…), `get_dataset()` (tokenize to input_ids + labels with `IGNORE_INDEX=-100` masking of prompt tokens), `preprocess_supervised_dataset`, `preprocess_pairwise_dataset` (chosen/rejected for RM), `split_train_eval`, `checksum` (SHA1 dataset pinning), `infer_max_len`, `local_dataset` loaders for json/jsonl/csv.
3. **Prediction** - `predict/predict.py`: load eval JSON, `extract_sql_prompt_dataset`, `ChatModel.chat()` per item with tqdm, write one SQL per line (`pred_sql.sql`), invalid outputs recorded as `Invalid Output!` lines so evaluation can continue.
4. **Evaluation** - see §2.

### 1.4 Key source file index

| Concern | File |
|---|---|
| Dataset registry + prompt templates | `src/dbgpt-hub-sql/dbgpt_hub_sql/configs/config.py` (`SQL_DATA_INFO`, `INSTRUCTION_PROMPT`, `INSTRUCTION_ONE_SHOT_PROMPT`, `INPUT_PROMPT`) |
| Schema serialization + SFT data build | `data_process/sql_data_process.py` (`decode_json_file`, `create_sft_raw_data`) |
| Tokenization/template engine | `data_process/data_utils.py` (`register_template`, `get_dataset`, `preprocess_supervised_dataset`, `split_train_eval`, `checksum`) |
| Multi-turn conversion (RM format) | `data_process/multi_turn_process.py` (merged_entry + boolean flags `[query, response, pos/neg…]`) |
| Table meta processor | `data_process/table_meta_data_processor.py` |
| External DB connectors for data gen | `data_process/connectors/base_connector.py`, `mysql_connector.py`, `anydb_connector.py` |
| Spider evaluation (EM + partial) | `eval/evaluation.py` (`evaluate()`, `Evaluator`, `eval_exact_match`, `eval_partial_match`, `eval_sel/where/group/having/order/and_or/nested/IUEN/keywords`, `count_component1/2` hardness, `build_foreign_key_map`, `rebuild_*` value/column mapping, `print_scores`) |
| Test-suite execution eval | `eval/exec_eval.py` (`result_eq`, `multiset_eq`, `unorder_row`, `quick_rej`, `get_constraint_permutation`, 60s TIMEOUT) |
| SQL AST-ish parsing for eval | `eval/process_sql.py`, `eval/parse.py` |
| BIRD-style eval (exec + efficiency) | `eval/evaluation_bird.py` (`execute_sql` time_ratio, `run_sqls_parallel` multiprocessing pool + `func_timeout`) |
| Programmatic eval entry | `eval/evaluation_api.py::evaluate_api` |
| Synthetic data generation | `data_generator/gpt_generator.py` (`GPTGenerator.generate_synthetic_dataset`), `llm_generator.py`, `utils.py` (COT_PROMPT, FEW_SHOTS_EXAMPLE) |
| Baseline registry + display | `baseline/baseline.json` (dataset→model→method→prompt→acc{metric→level}), `baseline/show_result.py` (pretty ColorTable, `init_baseline_json`) |
| SFT training | `train/sft_train.py`, `llm_base/chat_model.py`, `llm_base/model_trainer.py`, `llm_base/adapter.py` |
| NLU (intent/NER) | `src/dbgpt-hub-nlu/dbgpt_hub_nlu/intent.py`, `ner.py`, `trainer.py`, `model/qwen.py` (`Qwen2ForSequenceClassification`), `datasets/financial_report/` |
| GQL evaluators | `src/dbgpt-hub-gql/dbgpt_hub_gql/eval/evaluator/impl/iso-gql/grammar_evaluator.py` (ANTLR GQL.g4 parse check), `impl/tugraph-db/execution_evaluator.py` (two-server gold/predict exec compare, jaro similarity), `impl/tugraph-analytics/grammar_evaluator.py` (GeaFlow DSL jar), `eval/evaluation.py`, `data/tugraph-db-example/` (train/dev/gold) |

---

## 2. Key Architecture Controls (evaluation-centric - what MAKOS takes)

| # | Control | Upstream source | What it is | MAKOS disposition |
|---|---|---|---|---|
| 1 | **Dataset registry config** | `configs/config.py::SQL_DATA_INFO` | One declarative entry per benchmark (files, tables file, id field, output field, multi-turn flag) → identical processing for every dataset | **ADOPT_PATTERN** - evaluation harness benchmark registry schema in TS |
| 2 | **Schema-linked prompt format** | `sql_data_process.py::decode_json_file` | Canonical prose serialization of tables/columns/PK/FK (incl. composite PKs) + optional DDL mode + zero/one-shot template variants | **ADAPT** - Mercury's prompt builder for text-to-SQL datasets (reword, don't copy) |
| 3 | **Alpaca-style example envelope** | `{instruction, input, output, history}` + `dataset_info.json` column mapping | Uniform example schema decouples datasets from trainers | **ADOPT_PATTERN** - harness dataset record format |
| 4 | **Exact-match + partial-match suite** | `evaluation.py` | Component-level scoring: SELECT/WHERE/GROUP/HAVING/ORDER/AND-OR/nested/IUEN/keywords with precision/recall/F1 per component, hardness levels via `count_component` | **ADOPT_PATTERN** - Mercury SQL evaluation metrics (clause-level diagnostics, not just pass/fail) |
| 5 | **Execution-accuracy comparator** | `exec_eval.py` | Result equivalence over bags of rows: `unorder_row` for order-insensitive rows, `multiset_eq` for duplicates, column-permutation constraints via sampled rows (`get_constraint_permutation`), quick rejection | **ADOPT_PATTERN** - Mercury result comparison engine (the most transferable algorithm here) |
| 6 | **BIRD-style efficiency scoring** | `evaluation_bird.py` | Exec accuracy + `time_ratio = gt_time/pred_time` (valid efficiency score only counts when results match), parallel pool + per-query timeout (`func_timeout`) | **ADAPT** - efficiency metric concept for Mercury query scoring |
| 7 | **Grammar-based validity check** | hub-gql `grammar_evaluator.py` | ANTLR grammar parse of gold and predicted query: 1 = valid, 0 = predicted invalid, -1 = gold invalid | **ADAPT** - syntactic validity gate before execution (use a TS SQL parser instead of ANTLR) |
| 8 | **Two-server execution evaluation** | hub-gql `execution_evaluator.py` | Gold and predicted queries run against identical isolated instances, outputs compared (plus jaro string similarity for text results) | **ADAPT** - sandboxed dual-execution pattern for Mercury exec-eval |
| 9 | **Baseline registry JSON** | `baseline/baseline.json` + `show_result.py` | Nested dataset→model→method(base/lora/qlora)→prompt→metric→level score sheet, colored CLI table, leaderboard doc `docs/eval_llm_result.md` | **ADAPT** - harness baseline store + leaderboard view |
| 10 | **Prediction artifact contract** | `predict/predict.py` | One SQL per line in `pred_sql.sql`, empty→`no out`, unparseable→`Invalid Output!` so eval never crashes on bad model output | **ADOPT_PATTERN** - harness output artifact + resilience rules |
| 11 | **Multi-turn example conversion** | `multi_turn_process.py` | Rolls interactions into history arrays and (chosen/rejected) pairwise lists for RM training | **DEFER** - only relevant if MAKOS ever fine-tunes |
| 12 | **Synthetic dataset generation** | `data_generator/gpt_generator.py` | LLM (COT prompt + few-shot) generates N Q→SQL pairs per schema, balanced easy/medium/hard by counting | **ADAPT** - synthetic eval-case factory for Mercury datasets |
| 13 | **Model/template matrix** | README + `data_utils.register_template` | Per-model lora_target + chat template table (14 models) with verified result matrix | **EXCLUDE** - MAKOS does not host or fine-tune open weights |
| 14 | **SFT/LoRA/QLoRA + DeepSpeed training** | `train/sft_train.py`, `rm_train.py`, `configs/ds_config*.json` | PEFT training with quantization, deepspeed stage2/3, weight merge/export | **EXCLUDE** - out of scope, concepts only |
| 15 | **Intent/NER classification training** | hub-nlu `intent.py`, `ner.py` | Qwen2 seq/token classification + LoRA, sklearn precision/recall/F1 | **EXCLUDE** - MAKOS routes intents with prompts, not fine-tuned classifiers |
| 16 | **RM/PPO-style preference training** | `rm_train.py`, `oaast_rm` dataset | Pairwise reward model training, value head | **EXCLUDE** - not applicable to MAKOS runtime |

---

## 3. Feature Inventory Highlights (full list in `inventory-db-gpt.csv`)

Pipeline: multi-dataset SFT data prep (Spider/BIRD/CHASE/CoSQL/SParC/WikiSQL/NSQL-style 20w), schema-linking prompt builder, DDL representation mode, one-shot prompt variant, multi-turn history handling, per-model chat templates, LoRA/QLoRA quantized training, DeepSpeed multi-GPU, RM training, adapter merge/export, batch prediction, programmatic pipeline API.

Evaluation: exact match, 10 partial-match components, hardness levels (easy/medium/hard/extra/joint), turn accuracy, execution accuracy (EX), test-suite accuracy (TS), column-permutation-safe result comparison, BIRD valid-efficiency score, parallel execution with per-query timeout, grammar validity scoring (ANTLR), dual-instance execution eval, jaro text similarity, baseline JSON registry, colored result tables, published leaderboard, LLM-synthetic data generation.

NLU/GQL: intent classification fine-tune, NER fine-tune, financial-report NLU dataset, text2GQL datasets, TuGraph Cypher eval, ISO-GQL grammar eval, GeaFlow DSL eval.

---

## 4. Risks & Licensing

- **License**: `LICENSE` file at repo root is **MIT License, Copyright (c) 2023 magic.chen** (same copyright holder as the main platform repo). Permissive, commercial use and modification allowed with notice.
- **Dataset licensing is the real risk surface**: Spider, BIRD, CoSQL, CHASE, WikiSQL each carry their own academic/research licenses (Spider/BIRD are research-only for some uses, WikiSQL is BSD-ish). The **evaluation code patterns are MIT, but the bundled data files must never be shipped with MAKOS** - the harness should reference datasets by registry ID and require local download.
- The Spider evaluation logic itself descends from the Yale test-suite-sql-eval (acknowledged in README), when reimplementing in TS, reimplement the *algorithm* (multiset/permutation comparison), do not port the code.
- No upstream names, prompts, or example texts should be copied into MAKOS surfaces, prompt formats must be rewritten.
