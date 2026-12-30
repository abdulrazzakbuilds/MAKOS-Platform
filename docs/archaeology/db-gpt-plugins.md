# Archaeology: DB-GPT-Plugins → MAKOS Capability Registry Reference

Origin: `references/DB-GPT-Plugins` (upstream MIT) · shallow snapshot at HEAD
`e217fc8` (merge of PR #13 "new_search_engine", Oct 2023). Studied as a
**reference for MAKOS's capability/skill system** — manifest patterns, tool
registration, security controls, tool examples. No Python is ported.

> ⚠️ Size warning: this repo is tiny and effectively dormant. Its value is
> as a **specimen of the AutoGPT-compatible plugin contract** that the
> DB-GPT runtime (and its Web plugin-market UI, see `db-gpt-web.md`) was
> built to load — not as a large tool library. Read it as an interface
> definition plus three example tools.

---

## 1. What this repo actually is

A fork of the **AutoGPT plugin template** (`auto_gpt_plugin_template`)
retargeted as the DB-GPT plugin hub. Total tracked source:

```
main.py                              # PyCharm hello-world stub (dead)
requirements.txt                     # lint + data-stack deps (mostly stale)
run_pylint.py, pylintrc              # lint tooling
src/dbgpt_plugins/__init__.py        # EMPTY
src/dbgpt_plugins/create_plugins_here  # empty marker file
src/dbgpt_plugins/search_engine/      # the ONLY real plugin
  __init__.py                        # AutoGPTSearchEngine plugin class
  google_search.py  bing_search.py  baidu_search.py
  README.md  test_plugin.py  test_auto_gpt_baidu_plugin.py
  test_auto_gpt_bing.py  screenshots/
```

## 2. Plugin "manifest" — exact shape

**There is no JSON manifest file in this repo.** The AutoGPT packaging
convention (a zip containing the package plus a `.json` manifest with
`name, description, author, email, url, version`) is only partially honored —
metadata lives as **class attributes on the plugin class**
(`src/dbgpt_plugins/search_engine/__init__.py`):

| Field | Value in specimen | Where the Web UI surfaces it |
|---|---|---|
| `_name` | `"Search-Engine-Plugin"` | `name` |
| `_version` | `"0.2.0"` | `version` (rendered `v{version}` tag) |
| `_description` | `"This plug-in provides search for Internet information."` | `description` (2-line clamp + tooltip) |

The DB-GPT **hub schema** (what the market stores per plugin — see
`types/agent.ts` in the Web repo, which is the consumer of these plugins) is
the de-facto full manifest MAKOS should mirror in its capability registry:

```
name, description, author, email, version, type,
storage_channel, storage_url, download_param,
installed (bool), id, created_at          # market listing (IAgentPlugin)
file_name, user_name, tenant, user_code,
succ_count, use_count                     # installed-plugin stats (IMyPlugin)
```

## 3. Registration & execution model

The plugin class subclasses `AutoGPTPluginTemplate` and implements a
**capability-query + handler hook surface**. Each hook is paired with a
`can_handle_*()` predicate that the host calls before the hook:

| Hook pair | Purpose | Used by the specimen? |
|---|---|---|
| `can_handle_post_prompt` / `post_prompt(prompt)` | **Tool registration**: `prompt.add_command(label, command_name, arg_schema, callable)` | ✅ core |
| `can_handle_pre_command` / `pre_command(name, args) -> (name, args)` | **Command rewriting/routing** before execution | ✅ rewrites any engine choice to the configured one |
| `can_handle_post_command` / `post_command(name, response)` | Post-process tool output | declared, returns `False` |
| `can_handle_on_planning` / `on_planning(prompt, messages)` | Inject plan-time context | declared, unused |
| `can_handle_on_response` / `on_response(response)` | Transform LLM responses | declared, unused |
| `pre/on/post_instruction` | Instruction-pipeline interception | declared, unused |
| `can_handle_chat_completion` / `handle_chat_completion` | Wrap LLM calls | declared, unused |
| `can_handle_text_embedding` / `handle_text_embedding` | Wrap embeddings | declared, unused |
| `can_handle_user_input` / `user_input` | Pre-process user input | declared, unused |
| `can_handle_report` / `report(message)` | Progress reporting channel | declared, unused |

**Registration example (verbatim shape, `search_engine/__init__.py`):**

```python
prompt.add_command(
    "Internet information search engine",   # label (what the LLM sees)
    "google_search",                        # command name
    {"query": "<query>"},                   # argument schema
    _google_search,                         # callable
)
```

**Execution model**: the host LLM picks a command by name + args;
`pre_command` normalizes `(command_name, arguments)` (here: force every
search to the engine selected by `SEARCH_ENGINE`); the registered callable
runs synchronously in-process (plain `requests`); its return string is fed
back into the conversation.

## 4. Security controls

- **Allowlist / denylist** (README "Configuration"):
  `ALLOWLISTED_PLUGINS=plugin1,plugin2` (auto-approve loading) and
  `DENYLISTED_PLUGINS=…` (always block) via `.env` — i.e., load-time gating
  lives in the **host**, not the plugin.
- **Secrets** are environment-provided, never in code: `GOOGLE_API_KEY` +
  `GOOGLE_API_CX`, `BING_API_KEY` (Azure subscription key header), and
  `BAIDU_COOKIE` (scraped-session cookie).
- **Provider selection**: `SEARCH_ENGINE` ∈ {google, bing, baidu}, with a
  `LANGUAGE` fallback (en → google, else baidu).
- **No runtime sandboxing, permission scoping, or output validation**
  exists inside the plugin layer itself — the callable is arbitrary Python
  executing in the host process. MAKOS must not replicate this; treat the
  allow/deny env pattern as the only security idea worth adapting
  (and harden it with per-capability grants + runtime isolation).

## 5. Tool inventory (complete)

One plugin, three search backends:

| Tool | File | Mechanism | Output contract |
|---|---|---|---|
| `google_search` | `google_search.py` | Google Custom Search JSON API (`key`, `cx`, `num=10`) | **markdown view**: `### [title](link)\n snippet` (`search_to_view`) |
| `bing_search` | `bing_search.py` | Bing Web Search v7 (`Ocp-Apim-Subscription-Key`), `clean_text` HTML-strip | **inconsistent**: returns `json.dumps([{title, href, body}])` — no markdown view |
| `baidu_search` | `baidu_search.py` | HTML scrape of `baidu.com/s` with cookie + UA spoofing, BeautifulSoup parsing of `result c-container` divs | markdown view via `search_to_view` |

Shared helpers: `clean_text` (regex HTML-tag strip) and `search_to_view`
(list-of-results → markdown digest the LLM/UI can render directly).

## 6. Stale / broken / WIP assessment

| Item | Verdict |
|---|---|
| `main.py` | **Dead** — untouched PyCharm "print_hi" template |
| `src/dbgpt_plugins/__init__.py` | Empty |
| `create_plugins_here` | Empty scaffold marker (a promise of a plugin authoring flow that never landed) |
| README `db_dashboard` plugin link → `src/dbgpt_plugins/db_dashboard` | **Dangling** — the referenced directory does not exist; the "dashboard drawing plugin loaded by default" described in the README was removed or never merged. Its ghost survives in `requirements.txt` (pandas 1.5.2, matplotlib 3.3.2, duckdb 0.8.0, mpld3, pymysql, numpy) which the search plugin does not need |
| `requirements.txt` | **Wrong** — omits `requests` and `bs4`/`beautifulsoup4` (both imported), includes unused data-stack pins |
| `test_plugin.py` | Runs, but **asserts a bug**: sets `SEARCH_ENGINE="bing"` then expects `pre_command` to return `baidu_search` (passes only because the else-branch is baidu — documents the routing, enforces nothing) |
| `test_auto_gpt_baidu_plugin.py`, `test_auto_gpt_bing.py` | **Broken** — import `AutoGPTBaiduSearch` / `AutoGPTBingSearch`, classes that don't exist (pre-refactor leftovers from when each engine was its own plugin) |
| Upstream activity | Single squashed history in this clone; HEAD is an Oct 2023 merge. The plugin ecosystem was later absorbed into the main repo's `dbgpt-hub`/market mechanism; this repo is a dead branch |

**Overall**: 1 real plugin, 3 working tools, ~11 declared-but-empty hook
slots, 2 broken tests, 1 phantom plugin in docs. Use it for the *contract*,
not the code.

---

## 7. What MAKOS takes from this (see CSV rows PLG-001…)

1. **Capability-query + handler pairs** (`can_handle_*` before every hook) —
   a clean way for the runtime to discover optional capabilities.
2. **The hub manifest schema** (§2 table) as the shape of the MAKOS
   capability registry entry — including `use_count`/`succ_count`
   observability fields and `storage_channel/url` provenance.
3. **Label + command-name + arg-schema + callable** as the minimal tool
   registration tuple.
4. **Command rewriting at dispatch time** (`pre_command`) — normalize model
   tool choices onto configured providers.
5. **Provider abstraction behind one command** (one `search` capability,
   three configurable backends selected by env, with language-based
   defaulting).
6. **Env-based allow/deny lists** for interactionless activation — adapt
   into MAKOS's per-agent capability grants.
7. **`search_to_view` output normalization** — tools return a render-ready
   markdown digest, not raw API JSON (and its Bing counter-example shows why
   the contract must be uniform).
8. **Credentials via env, never code** — plus the lesson that the
   in-process-trust model is unacceptable for MAKOS.
