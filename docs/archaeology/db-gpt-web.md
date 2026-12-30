# Archaeology: DB-GPT-Web → MAKOS Kernel UI Patterns

Origin: `references/DB-GPT-Web` (upstream MIT) · shallow snapshot at HEAD `4b26a9d`
(Mar 2024, the v0.4.x era of the backend it fronts). Study scope per A-4 mandate:
**UI/UX interaction patterns only** — chat rendering, streaming markdown, chart display,
agent message affordances. MAKOS builds its own original UI; nothing here is copied.

---

## 1. Frontend architecture map

| Layer | Choice | Evidence (relative paths) |
|---|---|---|
| Framework | Next.js 13.4.7 **Pages Router**, React 18.2, TypeScript 5.1 | `package.json`, `pages/` |
| UI kits (dual!) | antd 5 **and** MUI Joy 5.0-beta side by side | `package.json`, e.g. `components/chat/completion.tsx` (both), `components/chat/chat-feedback.tsx` (Joy) |
| Styling | TailwindCSS 3.3 (`important: true`, `darkMode: 'class'`) + `tailwindcss-animated`; antd tokens + Joy CSS vars layered on top | `tailwind.config.js`, `pages/_app.tsx` |
| State | **One React Context for the whole app** (`ChatContext`) + `ahooks/useRequest` for server state. No Redux/Zustand | `app/chat-context.tsx` |
| API layer | Axios instance + typed `GET/POST/PATCH/PUT/DELETE` wrappers; `apiInterceptors()` converts every call into a `[error, data]` tuple and raises antd notifications | `client/api/index.ts`, `client/api/tools/interceptors.ts` |
| Streaming | `@microsoft/fetch-event-source` (POST + SSE), not WebSockets | `hooks/use-chat.ts` |
| Markdown | `react-markdown` + `rehype-raw` + `remark-gfm`; custom component registry | `components/chat/chat-content/config.tsx` |
| Charts | `@antv/g2` v5 via `@berryv/g2-react`; **`@antv/ava` Advisor** for chart-type recommendation; `@antv/s2` for tables | `components/chart/autoChart/*` |
| Editor | Monaco (`@monaco-editor/react`) for SQL/JSON; `react-syntax-highlighter` for read-only code; `sql-formatter` | `components/chat/monaco-editor.tsx`, `chat-content/code-preview.tsx` |
| Flow canvas | reactflow 11 with custom node/edge types | `pages/flow/canvas/index.tsx`, `components/flow/*` |
| i18n | i18next, single inline en dictionary + zh mapping, localStorage key | `app/i18n.ts` |
| Route progress | nprogress wired to `Router.events` **and** a monkey-patched `window.fetch` request counter | `components/layout/top-progress-bar.tsx` |

### Page inventory (`pages/`)
`chat` (scene-driven chat + dashboard editor), `app` (multi-agent app builder),
`flow` + `flow/canvas` (AWEL DAG editor), `models`, `database`, `knowledge` +
`knowledge/chunk`, `agent` (plugin market), `prompt`.

### The scene system
Chat behavior is selected by a `chat_mode` query param —
`chat_with_db_execute | chat_with_db_qa | chat_excel | chat_knowledge |
chat_dashboard | chat_execution | chat_agent | chat_flow` (`types/chat.ts`).
`pages/chat/index.tsx` swaps `ChatContainer` (preview) vs `DbEditor` (editor)
on an `isContract` flag; the header (`components/chat/header/index.tsx`)
conditionally renders model selector, DB selector, Excel upload, agent selector.

---

## 2. Chat / streaming pipeline (the part MAKOS wants)

Data flow, with exact files:

1. **`components/chat/chat-container.tsx`** — loads history (`getChatHistory`),
   keeps `history` in context. `handleChat` optimistically appends a
   `{role:'human'}` message **plus an empty `{role:'view'}` placeholder**, then
   calls the `useChat` hook with `onMessage/onDone/onClose/onError` callbacks.
2. **`hooks/use-chat.ts`** — `fetchEventSource(POST /api/v1/chat/completions)`
   with `openWhenHidden: true` and a memoized `AbortController` (aborted on
   unmount). Each SSE `event.data` is JSON-parsed and the **`.vis`** field is
   extracted; string sentinels control the stream:
   - `[DONE]` → `onDone()`
   - `[ERROR]…` → `onError()`
   - otherwise → `onMessage(message)`
3. **Replace vs append**: `chat-container.tsx` supports both
   `context = message` (full-frame replace, default) and
   `context += message` (incremental, when `data.incremental`) — the
   incremental path exists but is commented out for `chat_flow`.
4. **`components/chat/completion.tsx`** — message list with 50 ms-delayed
   autoscroll on every update, per-message copy button (strips the
   `\trelations:` suffix), retry (doc re-summarize), feedback dropdown, and a
   Monaco "JSON Editor" modal for inspecting raw view payloads.

### The custom-tag / fenced-block protocol (the crown jewel)
Two complementary mechanisms render rich agent output inside a markdown stream:

- **`components/chat/chat-content/index.tsx`** — scans `context` for
  `<dbgpt-view …>{json}</dbgpt-view>` tags, JSON-parses each into
  `{name, status: todo|runing|failed|completed, result, err_msg}`, and swaps
  them for `<custom-view>{i}</custom-view>` placeholders. A markdown component
  override renders each placeholder as a **plugin execution card**: colored
  status header (gray/blue/red/green + Clock/Loading/Close/Check icon) with
  the markdown `result` or the `err_msg` as body. A `\trelations:` suffix
  renders as antd `Tag` chips (provenance display).
- **`components/chat/chat-content/config.tsx`** — a **fenced-code dispatch
  registry**: code blocks whose language is `agent-plans`, `agent-messages`,
  `vis-convert-error`, `vis-dashboard`, `vis-chart`, `vis-plugin`,
  `vis-code` are JSON.parse'd and routed to a rich component; **on any parse
  failure they fall back to a plain `CodePreview`** so streams never break.
  Custom inline tags `chart-view`, `references`, `summary` get first-class
  renderers; tags nested inside code fences are extracted and re-rendered
  separately (`matchCustomeTagValues`).

### Rich renderers worth stealing as affordances
| Component | Pattern |
|---|---|
| `chat-content/agent-plans.tsx` | antd Collapse of plan steps: `{name, agent, status: complete|todo}` header with check/clock icon, markdown body per step |
| `chat-content/agent-messages.tsx` | multi-agent transcript rows: model icon, `sender → receiver` label, markdown body — cheap, legible inter-agent visibility |
| `chat-content/vis-plugin.tsx` | standalone tool-call card (same 4-state status header as dbgpt-view) |
| `chat-content/vis-code.tsx` | tabbed multi-file code display + "Terminal" panel with `exit_success` check/close icon + markdown-rendered log |
| `chat-content/vis-convert-error.tsx` | red failure card: display_type header, thought body, formatted SQL |
| `chat-content/config.tsx` `references` | knowledge citations: numbered `[i] name` rows, chunk-id chips in Popovers showing content / meta_info / **recall_score**; backward-compatible dual parse (children JSON vs tag props) |
| `chat-content/config.tsx` `summary` | "Document Summary" heading wrapper |

### Input affordances
`components/common/completion-input.tsx` — auto-size TextArea (1–4 rows),
Enter=submit / Shift+Enter=newline, send button with loading, doc-list strip
above the input (colored per-file sync status buttons deep-linking to the
chunk page), paperclip doc-upload that **auto-triggers a streaming summary**
(`hooks/use-summary.ts` reuses `useChat` against
`/knowledge/document/summary`), and `components/common/prompt-bot.tsx` — a
floating button with a Popover of public/private prompts that **appends**
the chosen prompt to the current input.

---

## 3. Chart & visualization approach

- **`components/chat/chat-content/chart-view.tsx` / `vis-chart.tsx`** —
  three-tab Tabs per result: **Chart | SQL | Data**. SQL is pretty-printed
  with `sql-formatter` (mysql dialect); Data is an auto-column antd Table
  built from `Object.keys(data[0])`. `response_table` type defaults to the
  Data tab, everything else to Chart.
- **`components/chart/autoChart/index.tsx`** — feeds data to an
  `@antv/ava` **Advisor** (`advisor/pipeline.ts` `customizeAdvisor` builds a
  Chart Knowledge Base from custom chart definitions, honors
  include/exclude scope + rule config), gets back ranked **Advices**
  (chart-type recommendations), sorts them by the backend-requested type,
  and renders via G2 with the current theme. A **Select lets the user switch
  chart type** among the ranked advices. Empty state when nothing fits.
- **`components/chat/chat-content/vis-dashboard.tsx`** — multi-chart
  dashboard in a message: `chartLayout` row templates
  (`[[2],[1,2],[1,3],[2,1,2],[2,1,3],[3,1,3],[3,2,3]]`) chosen by
  `chart_count`; each cell shows title / describe / AutoChart.
- **`components/chart/index.tsx`** — report-mode dashboard:
  `IndicatorValue` charts are pulled out to their own KPI card row
  (name/value cards), remaining charts flow through a `chartLengthMap`
  per-count row algorithm; LineChart / BarChart / TableChart dispatch.

---

## 4. Dashboard & agent UI patterns

- **`chat_dashboard` split layout** (`components/chat/chat-container.tsx`):
  charts own 3/4 width (scrollable), chat is a right rail with border-l;
  large empty-state illustration until the first report exists; sidebar
  auto-collapses on this scene.
- **Preview/Editor toggle** (`components/chat/mode-tab/index.tsx`): radio
  "Preview | Editor" switches `ChatContainer ⇄ DbEditor`.
- **`components/chat/db-editor.tsx`** — SQL workbench: schema **Tree** with
  live search + highlight and type/comment tooltips (nullable info), round
  selector (conversation rounds), Monaco editor where the first SQL comment
  line is the agent's "thoughts" (`-- thought\n sql` convention,
  `resolveSqlAndThoughts`), Run/Save buttons hitting
  `/v1/editor/sql/run`, `/v1/editor/chart/run`, editor submit endpoints,
  result table + live chart preview below.
- **App builder** (`pages/app/index.tsx`, `components/app/app-modal.tsx`):
  app cards with star/collect, create/edit modal with `team_mode`
  (`awel_layout | singe_agent | auto_plan`), per-agent tabbed panels
  (`components/app/agent-panel.tsx`) binding llm_strategy,
  prompt_template and **resources** (knowledge/datasource pickers),
  and `components/app/dag-layout.tsx` previewing the flow read-only.
- **Flow canvas** (`pages/flow/canvas/index.tsx` + `components/flow/`):
  palette fetched from backend, grouped operator/resource categories with
  count badges + search (`add-nodes.tsx`), HTML5 drag-to-canvas with unique
  node ids, deletable edges, required-field validation that flags the
  offending node, name auto-slugification, deploy toggle, `beforeunload`
  guard.
- **Plugin market** (`pages/agent/index.tsx`, `components/agent/market-plugins.tsx`
  + `my-plugins.tsx`): Market/My tabs; search, "update from GitHub",
  install/uninstall with per-card spinner, GitHub link, metadata tags
  (author/version/type/storage_channel); My Plugins supports **zip upload**
  with 60 s timeout and shows use/success counts (`types/agent.ts`).

---

## 5. Theme system

- `app/chat-context.tsx` resolves initial mode from `localStorage` →
  `prefers-color-scheme`, exposes `mode` + `setMode`.
- `pages/_app.tsx` syncs the mode to: body class (`light`/`dark` for
  Tailwind), antd `ConfigProvider` (`theme.darkAlgorithm` + custom
  `#232734` bg), and MUI Joy `useColorScheme`. Charts read the same mode
  (G2 `theme: mode`, syntax-highlighter style swap in `code-preview.tsx`).
- Tailwind tokens (`tailwind.config.js`): `theme-primary #0069fe`,
  `light #f7f7f7`, `dark #151622`, `dark-container #232734`.
- Language toggle zh/en persisted via `STORAGE_LANG_KEY`.

---

## 6. Maintenance assessment

Snapshot is March 2024 and the code is representative of the upstream's
mature phase. Quality notes:

**Good** — consistent typed API layer; the `[error, data]` interceptor
discipline; the fenced-block render registry is defensive (never breaks a
stream); chart advice pipeline is a genuinely sophisticated piece.

**Debt / hazards to not inherit**:
- **Dual UI kits** (antd + Joy) inflate the bundle and force a triple theme
  sync (Tailwind + antd + Joy) — MAKOS should have one kit + Tailwind.
- **Single global Context**: every SSE chunk does `setHistory([...tempHistory])`
  at the root, re-rendering the whole tree per token. MAKOS should scope
  streaming state to the message component.
- `next/dynamic({ssr:false})` for the main chat — effectively an SPA; no SSR
  benefit from Next.
- Dead code paths (incremental flag commented), a 471-line inline i18n
  dictionary, `screenshots/` gifs committed to the repo, zero tests.
- Known upstream bug visible in the code: `pluginViewStatusMapper` keys use
  `runing`/`completed` in `index.tsx` but `complete` in `vis-plugin.tsx` —
  status vocabularies drifted between files.

**Verdict**: strong pattern donor for chat streaming, rich-message protocol,
chart display, and agent execution visibility; do not clone the
architecture (state, dual-kit, no-SSR) wholesale.

---

## 7. Top patterns to adopt (see CSV rows WEB-001…)

1. SSE hook with sentinels + abort (§2.2)
2. Optimistic human/view placeholder append (§2.1)
3. `<custom-view>` status-card protocol for tool/agent steps (§2, dbgpt-view)
4. Fenced-code → rich-component registry with fallback (§2)
5. Chart|SQL|Data tabs + sql-formatter (§3)
6. AVA-style chart advice + user-switchable chart type (§3)
7. Dashboard row-layout algorithms (§3)
8. 3/4 + 1/4 dashboard-chat split (§4)
9. References citations with chunk popover + recall score (§2)
10. Agent plans collapse + sender→receiver transcripts (§2)
11. Scene-switchable chat headers + Preview/Editor toggle (§1, §4)
12. Status-chip doc strip + auto-summary upload (§2 input)
13. Per-message feedback (category/slider/notes) and copy (§2.4)
14. Theme: localStorage + prefers-color-scheme + single class strategy (§5)
15. Error-tuple interceptor + long-op timeout table (§1)
