/**
 * HUMAIN - the tool belt.
 *
 * Every plane of the MAKOS kernel becomes a tool the master agent can call,
 * plus the agent-native capabilities ported from the source design: live web
 * research, curated memory, todo planning, skills, cross-session recall,
 * subagent delegation and a sandboxed workspace. Specialist mining/viz tools
 * from the ATLAS/NOVA mesh are bridged in directly.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getZAI } from '@/lib/makos/core/llm';
import { runQuery, guardSql } from '@/lib/makos/mercury/engine';
import { listTablesMeta } from '@/lib/makos/mercury/schema';
import { search as knowledgeSearch } from '@/lib/makos/venus/retrieval';
import { addDoc } from '@/lib/makos/venus/indexer';
import { runTask, type MarsTaskType, type MarsPayload } from '@/lib/makos/mars/runner';
import { TOOLS as AGENT_TOOLS, type ToolArgs, type ToolOutput } from '@/lib/makos/agents/tools';
import { runAnalyst } from '@/lib/makos/agents/analyst';
import { runScientist } from '@/lib/makos/agents/scientist';
import { applyMemoryBatch, listMemories } from './memory';
import {
  listAllSkills,
  getSkill,
  renderSkillBody,
  createSkill,
  patchSkill,
  deleteSkill,
  bumpSkillUsage,
} from './skills';
import { searchSessions } from './sessions';
import { registerTool, HUMAIN_TOOLS, type HumainToolDef } from './registry';
import type { Artifact, MemoryOperation, TodoItem } from '@/types/humain';

const WS_ROOT = path.join(process.cwd(), 'data', 'humain-workspace');

/* --------------------------------- helpers ---------------------------------- */

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function argString(args: ToolArgs, key: string, fallback = ''): string {
  const v = args[key];
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  return fallback;
}

function argNumber(args: ToolArgs, key: string, fallback: number): number {
  const v = args[key];
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function argStringList(args: ToolArgs, key: string): string[] {
  const v = args[key];
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'string') return v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

function tableArtifact(title: string, result: {
  columns: string[];
  rows: Record<string, string | number | null>[];
  rowCount: number;
  sql: string;
  durationMs: number;
}): Artifact {
  return {
    type: 'table',
    title,
    columns: result.columns.slice(0, 14),
    rows: result.rows.slice(0, 60),
    rowCount: result.rowCount,
  };
}

async function ensureWorkspace(): Promise<string> {
  await fs.mkdir(WS_ROOT, { recursive: true });
  return WS_ROOT;
}

function safeWsPath(rel: string): string {
  const clean = rel.replace(/^[/\\]+/, '').replace(/\.\.[/\\]/g, '');
  const abs = path.join(WS_ROOT, clean);
  if (!abs.startsWith(WS_ROOT)) throw new Error('path escapes the workspace');
  return abs;
}

/* -------------------------------- research ---------------------------------- */

interface WebSearchItem {
  url?: string;
  name?: string;
  title?: string;
  snippet?: string;
  description?: string;
  date?: string;
  host_name?: string;
}

type WebSearchResponse = WebSearchItem[] | { results?: WebSearchItem[] } | { data?: { results?: WebSearchItem[] } };

function normalizeSearchItems(raw: WebSearchResponse): WebSearchItem[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as { results?: WebSearchItem[]; data?: { results?: WebSearchItem[] } };
    if (Array.isArray(obj.results)) return obj.results;
    if (obj.data && Array.isArray(obj.data.results)) return obj.data.results;
  }
  return [];
}

async function invokeWebSearch(query: string, limit: number, recency: number): Promise<WebSearchItem[]> {
  const zai = await getZAI();
  let raw: WebSearchResponse;
  if (recency > 0) {
    raw = (await zai.functions.invoke('web_search', { query, num: limit, recency_days: recency })) as WebSearchResponse;
    let items = normalizeSearchItems(raw);
    if (items.length > 0) return items;
    // Recency filter too tight - fall through to the unfiltered call.
  }
  raw = (await zai.functions.invoke('web_search', { query, num: limit })) as WebSearchResponse;
  return normalizeSearchItems(raw);
}

registerTool({
  name: 'web_search',
  category: 'research',
  emoji: '🔍',
  description: 'Search the live web and get ranked results (title, url, snippet).',
  schema: '{"query": "search terms", "limit": 5, "recency_days": 30} // limit 1-10',
  run: async (args) => {
    const query = argString(args, 'query');
    if (!query) throw new Error('query required');
    const limit = Math.min(10, Math.max(1, argNumber(args, 'limit', 5)));
    const recency = argNumber(args, 'recency_days', 0);
    const items = await invokeWebSearch(query, limit, recency);
    if (items.length === 0) return { summary: `no results for "${query}"` };
    const lines = items.slice(0, limit).map((r, i) => {
      const title = (r.name ?? r.title ?? '(untitled)').slice(0, 120);
      const url = r.url ?? '';
      const desc = (r.snippet ?? r.description ?? '').slice(0, 220);
      const date = r.date ? ` (${r.date})` : '';
      return `${i + 1}. ${title}${date}\n   ${url}\n   ${desc}`;
    });
    return { summary: lines.join('\n') };
  },
});

registerTool({
  name: 'web_extract',
  category: 'research',
  emoji: '📄',
  description: 'Read up to 5 web pages and get their readable text (title + content).',
  schema: '{"urls": ["https://...", "https://..."]}',
  run: async (args) => {
    const urls = argStringList(args, 'urls').slice(0, 5);
    if (urls.length === 0) throw new Error('urls required');
    const zai = await getZAI();
    const out = await Promise.all(
      urls.map(async (url) => {
        try {
          const res = (await zai.functions.invoke('page_reader', { url })) as {
            data?: { title?: string; html?: string; url?: string };
          };
          const title = res?.data?.title ?? url;
          const html = res?.data?.html ?? '';
          const text = htmlToText(html);
          return `## ${title}\n${url}\n\n${truncate(text, 5000)}`;
        } catch (err) {
          return `## ${url}\n[TOOL_ERROR] ${err instanceof Error ? err.message : String(err)}`;
        }
      })
    );
    return { summary: out.join('\n\n---\n\n') };
  },
});

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------------------------------- memory ----------------------------------- */

registerTool({
  name: 'memory',
  category: 'memory',
  emoji: '🧠',
  description: 'Curate your long-term memory: atomic batch of add/replace/remove on the memory or user store.',
  schema:
    '{"operations": [{"action": "add", "target": "memory", "content": "durable fact"}, {"action": "remove", "target": "user", "old_text": "locator text"}]}',
  mainOnly: true,
  run: async (args) => {
    const raw = args.operations ?? args.ops;
    if (!Array.isArray(raw) || raw.length === 0) {
      const [mem, user] = await Promise.all([listMemories('memory'), listMemories('user')]);
      const view = [
        ...(user.length > 0 ? ['USER PROFILE:'] : []),
        ...user.map((m) => `- ${m.content}`),
        ...(mem.length > 0 ? ['MEMORY:'] : []),
        ...mem.map((m) => `- ${m.content}`),
      ];
      return { summary: view.length > 0 ? view.join('\n') : '(memory is empty - add with operations)' };
    }
    const ops = raw
      .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
      .map((o) => ({
        action: (typeof o.action === 'string' ? o.action : 'add') as MemoryOperation['action'],
        target: (o.target === 'user' ? 'user' : 'memory') as MemoryOperation['target'],
        content: typeof o.content === 'string' ? o.content : undefined,
        old_text: typeof o.old_text === 'string' ? o.old_text : undefined,
      }));
    const result = await applyMemoryBatch(ops);
    return { summary: `memory batch: ${result.applied} applied\n${result.lines.join('\n')}` };
  },
});

/* --------------------------------- planning ----------------------------------- */

let currentTodos: TodoItem[] = [];

/** The live todo store the loop reads for the prompt + events. */
export function getTodos(): TodoItem[] {
  return currentTodos;
}

export function resetTodos(): void {
  currentTodos = [];
}

const TODO_STATUSES = new Set(['pending', 'in_progress', 'completed', 'cancelled']);

registerTool({
  name: 'todo_list',
  category: 'planning',
  emoji: '📋',
  description:
    'Maintain your task plan. Call with no args to read. One in_progress at a time; mark completed only after verified.',
  schema:
    '{"todos": [{"id": "1", "content": "step", "status": "pending|in_progress|completed|cancelled"}], "merge": true}',
  run: async (args) => {
    const rawList = args.todos;
    if (!Array.isArray(rawList) || rawList.length === 0) {
      if (currentTodos.length === 0) return { summary: '(no active plan - create one for multi-step tasks)' };
      return { summary: renderTodos(currentTodos) };
    }
    const incoming = rawList
      .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
      .slice(0, 64)
      .map((t) => {
        const status = typeof t.status === 'string' && TODO_STATUSES.has(t.status) ? t.status : 'pending';
        return {
          id: String(t.id ?? Math.random().toString(36).slice(2, 7)),
          content: String(t.content ?? '').slice(0, 400),
          status: status as TodoItem['status'],
        };
      })
      .filter((t) => t.content.length > 0);
    if (args.merge === true) {
      const byId = new Map(currentTodos.map((t) => [t.id, t]));
      for (const t of incoming) byId.set(t.id, t);
      currentTodos = Array.from(byId.values()).slice(0, 64);
    } else {
      currentTodos = incoming;
    }
    return { summary: `plan updated (${currentTodos.length} items):\n${renderTodos(currentTodos)}` };
  },
});

function renderTodos(todos: TodoItem[]): string {
  return todos.map((t) => `- [${t.status}] ${t.content}`).join('\n');
}

/* ---------------------------------- skills ----------------------------------- */

registerTool({
  name: 'skills_list',
  category: 'skills',
  emoji: '📚',
  description: 'List your skills (procedural memory) with status and usage.',
  schema: '{}',
  run: async () => {
    const skills = await listAllSkills();
    if (skills.length === 0) return { summary: '(no skills yet - they are created after complex missions)' };
    return {
      summary: skills
        .slice(0, 30)
        .map((s) => `- ${s.name} [${s.status}] used ${s.usageCount}× - ${s.description.slice(0, 90)}`)
        .join('\n'),
    };
  },
});

registerTool({
  name: 'skill_view',
  category: 'skills',
  emoji: '📖',
  description: 'Load a skill\'s full procedure before applying it to the current task.',
  schema: '{"name": "skill name"}',
  run: async (args) => {
    const name = argString(args, 'name');
    if (!name) throw new Error('name required');
    const skill = await getSkill(name);
    if (!skill) return { summary: `[TOOL_ERROR] skill "${name}" not found - call skills_list first` };
    void bumpSkillUsage(name).catch(() => undefined);
    return { summary: renderSkillBody(skill) };
  },
});

registerTool({
  name: 'skill_manage',
  category: 'skills',
  emoji: '🛠️',
  description: 'Create or improve a skill (procedural memory) from a procedure that worked.',
  schema:
    '{"action": "create", "name": "Title Case", "description": "one line", "steps": ["..."], "tools": ["web_search"]} // also patch/delete',
  mainOnly: true,
  run: async (args) => {
    const action = argString(args, 'action', 'create');
    const name = argString(args, 'name');
    if (!name) throw new Error('name required');
    if (action === 'create') {
      const steps = argStringList(args, 'steps');
      if (steps.length < 2) throw new Error('steps need at least 2 entries');
      const created = await createSkill({
        name,
        description: argString(args, 'description', '(no description)'),
        steps,
        tools: argStringList(args, 'tools'),
        origin: 'self',
      });
      return { summary: `skill created: ${created.name} (v${created.version}) - ${created.description}` };
    }
    if (action === 'patch') {
      const steps = argStringList(args, 'steps');
      const updated = await patchSkill(name, {
        ...(steps.length > 0 ? { steps } : {}),
        ...(argString(args, 'description') ? { description: argString(args, 'description') } : {}),
      });
      return { summary: `skill updated: ${updated.name} (v${updated.version})` };
    }
    if (action === 'delete') {
      return { summary: await deleteSkill(name) };
    }
    throw new Error(`unknown action "${action}" (create | patch | delete)`);
  },
});

/* ------------------------------ session recall ------------------------------- */

registerTool({
  name: 'session_search',
  category: 'memory',
  emoji: '🗂️',
  description: 'Search your past sessions and recall what was discussed or concluded.',
  schema: '{"query": "topic or keywords"}',
  run: async (args) => {
    const query = argString(args, 'query');
    if (!query) throw new Error('query required');
    const hits = await searchSessions(query, 8);
    if (hits.length === 0) return { summary: `no past sessions match "${query}"` };
    return {
      summary: hits
        .map(
          (h) =>
            `- [${h.role}] in "${h.sessionTitle}" (${h.createdAt.slice(0, 10)}): ${h.snippet.slice(0, 200)}`
        )
        .join('\n'),
    };
  },
});

/* ----------------------------------- data ------------------------------------ */

registerTool({
  name: 'sql_query',
  category: 'data',
  emoji: '🗄️',
  description: 'Run read-only SQL against the connected datasets (SELECT only, 500 row cap).',
  schema: '{"sql": "SELECT region, SUM(revenue) AS total FROM ds_sales GROUP BY region"}',
  run: async (args) => {
    const sql = argString(args, 'sql');
    if (!sql) throw new Error('sql required');
    guardSql(sql);
    const result = await runQuery(sql);
    const head = result.rows.slice(0, 12);
    const lines = head.map((r) => result.columns.map((c) => String(r[c] ?? '∅')).join(' | '));
    return {
      summary:
        `${result.rowCount} rows in ${result.durationMs}ms - columns: ${result.columns.join(', ')}\n` +
        `${lines.join('\n')}${result.rowCount > 12 ? `\n…(+${result.rowCount - 12} more)` : ''}`,
      artifacts: [tableArtifact('SQL result', result)],
    };
  },
});

registerTool({
  name: 'dataset_digest',
  category: 'data',
  emoji: '🗂️',
  description: 'Schema digest of every connected dataset (tables, rows, columns).',
  schema: '{}',
  run: async () => {
    const tables = await listTablesMeta();
    if (tables.length === 0) return { summary: '(no datasets connected)' };
    return {
      summary: tables
        .slice(0, 20)
        .map((t) => `- ${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name}:${c.type}`).join(', ')}`)
        .join('\n'),
    };
  },
});

/* --------------------------------- knowledge --------------------------------- */

registerTool({
  name: 'super_rag',
  category: 'knowledge',
  emoji: '🕸️',
  description:
    'Route-aware retrieval + grounded synthesis: classifies the question across retrieval lanes (exact, keyword/hybrid, structured SQL, lineage, spider), assembles an evidence pack with provenance and freshness, then synthesizes with citations. Prefer this over knowledge_search for analytical questions.',
  schema: '{"query": "question or topic", "limit": 5}',
  run: async (args) => {
    const query = argString(args, 'query');
    if (!query) throw new Error('query required');
    const limit = Math.min(8, Math.max(2, argNumber(args, 'limit', 5)));
    const { assembleEvidencePack, synthesizeWithEvidence } = await import(
      '@/lib/makos/venus/superrag'
    );
    const pack = await assembleEvidencePack(query, limit);
    const synth = await synthesizeWithEvidence(query, pack);
    const routes = pack.routes.routes.join('+');
    return {
      summary:
        `ROUTES ${routes} - ${pack.routes.reason}\n\n${synth.answer}\n\n` +
        `EVIDENCE (${pack.items.length} items, fresh ${pack.freshAsOf.slice(0, 19)}Z):\n` +
        pack.items
          .map((it, i) => `  [E${i + 1}] ${it.source} (${it.method ?? it.kind}) - ${it.text.slice(0, 140)}`)
          .join('\n'),
    };
  },
});

registerTool({
  name: 'knowledge_search',
  category: 'knowledge',
  emoji: '📚',
  description: 'Hybrid RAG search over the knowledge base (BM25 + TF-IDF + RRF, cited snippets).',
  schema: '{"query": "governance policy", "limit": 5}',
  run: async (args) => {
    const query = argString(args, 'query');
    if (!query) throw new Error('query required');
    const limit = Math.min(10, Math.max(1, argNumber(args, 'limit', 5)));
    const hits = await knowledgeSearch(query, limit);
    if (hits.length === 0) return { summary: `no knowledge matches "${query}"` };
    return {
      summary: hits
        .map((h, i) => `${i + 1}. [${h.docTitle}] (score ${h.score.toFixed(3)}, ${h.method})\n   ${h.text.slice(0, 320)}`)
        .join('\n'),
    };
  },
});

registerTool({
  name: 'knowledge_add',
  category: 'knowledge',
  emoji: '➕',
  description: 'Index a document into the knowledge base (chunked + hybrid-searchable).',
  schema: '{"title": "Doc title", "content": "full text"}',
  run: async (args) => {
    const title = argString(args, 'title');
    const content = argString(args, 'content');
    if (!title || !content) throw new Error('title and content required');
    const doc = await addDoc(title, content, 'humain');
    return { summary: `indexed "${doc.title}" (${doc.chunkCount ?? 'multi'} chunks, hybrid-searchable)` };
  },
});

/* ------------------------------- specialist mesh ------------------------------ */

/** Bridge a specialist (ATLAS/NOVA) tool into the HUMAIN belt. */
function bridgeAgentTool(id: string, category: HumainToolDef['category'], emoji: string): void {
  const def = AGENT_TOOLS[id];
  if (!def) return;
  registerTool({
    name: id,
    category,
    emoji,
    description: briefFor(id),
    schema: def.schema,
    run: def.run,
  });
}

function briefFor(id: string): string {
  const briefs: Record<string, string> = {
    profile_dataset: 'Profile a dataset: types, nulls, distincts, distributions.',
    descriptive_stats: 'Descriptive statistics (mean, std, min/max, quartiles) for numeric columns.',
    correlation_matrix: 'Pearson + Spearman correlation matrix with p-values.',
    linear_regression: 'OLS linear regression with R², coefficients and residuals.',
    kmeans_clustering: 'k-means++ clustering with silhouette score and segment profiles.',
    outlier_detection: 'Outlier detection (z-score and IQR methods).',
    forecast_trend: 'Trend forecasting with seasonal detection.',
    feature_engineering: 'Feature engineering (lags, rolls, ratios, encodings).',
    logistic_regression: 'Logistic regression classifier with accuracy/precision/recall.',
    hierarchical_clustering: 'Hierarchical (agglomerative) clustering with dendrogram cuts.',
    dbscan_clustering: 'DBSCAN density clustering with noise detection.',
    decision_tree: 'Decision tree classifier with feature importances.',
    knn_classifier: 'k-NN classifier with k tuning.',
    naive_bayes: 'Naive Bayes classifier.',
    apriori_rules: 'Association rule mining (support, confidence, lift).',
    pca_analysis: 'PCA dimensionality reduction with explained variance.',
    hypothesis_testing: 'Parametric hypothesis tests (t-test, ANOVA, chi²).',
    time_series_decomposition: 'Time series decomposition (trend/seasonal/residual).',
    build_chart: 'Build a chart artifact (bar/line/pie/area/scatter…) rendered live in the console.',
    build_dashboard: 'Build a multi-chart dashboard artifact.',
    business_summary: 'Narrative business summary of a dataset.',
    scientific_report: 'Full scientific report on a mining result.',
  };
  return briefs[id] ?? `Specialist tool ${id}.`;
}

bridgeAgentTool('profile_dataset', 'data', '📊');
bridgeAgentTool('descriptive_stats', 'mining', '📈');
bridgeAgentTool('correlation_matrix', 'mining', '🔗');
bridgeAgentTool('linear_regression', 'mining', '📐');
bridgeAgentTool('kmeans_clustering', 'mining', '🧩');
bridgeAgentTool('outlier_detection', 'mining', '⚡');
bridgeAgentTool('forecast_trend', 'mining', '🔮');
bridgeAgentTool('feature_engineering', 'mining', '⚙️');
bridgeAgentTool('logistic_regression', 'mining', '📊');
bridgeAgentTool('hierarchical_clustering', 'mining', '🌲');
bridgeAgentTool('dbscan_clustering', 'mining', '🕳️');
bridgeAgentTool('decision_tree', 'mining', '🌳');
bridgeAgentTool('knn_classifier', 'mining', '📍');
bridgeAgentTool('naive_bayes', 'mining', '🎲');
bridgeAgentTool('apriori_rules', 'mining', '🧮');
bridgeAgentTool('pca_analysis', 'mining', '📉');
bridgeAgentTool('hypothesis_testing', 'mining', '🧪');
bridgeAgentTool('time_series_decomposition', 'mining', '🌊');
bridgeAgentTool('build_chart', 'viz', '🎨');
bridgeAgentTool('build_dashboard', 'viz', '🖼️');
bridgeAgentTool('business_summary', 'data', '📝');
bridgeAgentTool('scientific_report', 'mining', '🧾');

/* --------------------------- specialist dispatch ------------------------------ */

registerTool({
  name: 'dispatch_agent',
  category: 'delegate',
  emoji: '🤖',
  description:
    'Dispatch a complete mission to a specialist: ATLAS (AI Analyst - dashboards, visualization, BI narrative) or NOVA (AI Scientist - full mining pipeline, statistics, modeling).',
  schema: '{"agent": "atlas|nova", "goal": "full natural-language mission"}',
  run: async (args) => {
    const agent = argString(args, 'agent').toLowerCase();
    const goal = argString(args, 'goal') || argString(args, 'message');
    if (!goal) throw new Error('goal required');
    const started = Date.now();
    if (agent === 'atlas') {
      const result = await runAnalyst(goal, 'humain');
      return {
        summary: `ATLAS completed in ${result.durationMs}ms:\n${truncate(result.answer, 3000)}`,
        artifacts: result.artifacts,
      };
    }
    if (agent === 'nova') {
      const result = await runScientist(goal, 'humain');
      return {
        summary: `NOVA completed in ${result.durationMs}ms:\n${truncate(result.answer, 3000)}`,
        artifacts: result.artifacts,
      };
    }
    throw new Error('agent must be "atlas" or "nova"');
  },
});

/* --------------------------------- delegation --------------------------------- */

registerTool({
  name: 'delegate_task',
  category: 'delegate',
  emoji: '👥',
  description:
    'Spawn isolated subagents for parallel workstreams. Each runs its own tool loop and returns a self-contained result.',
  schema: '{"tasks": [{"goal": "what to accomplish", "context": "background"}]} // up to 3 tasks',
  mainOnly: true,
  run: async (args) => {
    const raw = args.tasks;
    const tasks = (Array.isArray(raw) ? raw : [raw])
      .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
      .slice(0, 3)
      .map((t) => ({
        goal: String(t.goal ?? '').slice(0, 4000),
        context: typeof t.context === 'string' ? t.context.slice(0, 4000) : undefined,
      }))
      .filter((t) => t.goal.length > 0);
    if (tasks.length === 0) throw new Error('tasks[] with goal required');
    // Lazy import breaks the module cycle (loop → tools → loop).
    const { runSubagent } = await import('./loop');
    const results = await Promise.all(
      tasks.map(async (task) => {
        const res = await runSubagent(task.goal, task.context);
        return `## ${task.goal.slice(0, 100)}\nstatus: ${res.status} · ${res.iterations} iterations · ${res.durationMs}ms\n${truncate(res.result, 3500)}`;
      })
    );
    return { summary: results.join('\n\n') };
  },
});

/* ------------------------------ the workforce bridge --------------------------- */
/**
 * run_employee - the universal bridge between every MAKOS surface (command
 * center, missions, workflows, actions, the master agent itself) and the AI
 * HQ workforce. A real employee is assigned the goal, runs the full governed
 * tool loop with checkpoints, and returns a self-contained result.
 */
registerTool({
  name: 'run_employee',
  category: 'delegate',
  emoji: '🧑‍💼',
  description:
    'Dispatch real work to an AI HQ employee. The employee plans, uses their permitted tools (data, knowledge, web, files, browser, reports), and returns a complete result with any artifacts.',
  schema:
    '{"goal": "the objective in natural language", "employee": "employee name or title (optional - auto-picks the best active employee)", "totalSteps": 8} // totalSteps for long multi-step work',
  run: async (args) => {
    const goal = argString(args, 'goal') || argString(args, 'task') || argString(args, 'message');
    if (!goal) throw new Error('goal required');
    const wantName = argString(args, 'employee').trim();
    // 0 = a normal bounded dispatch (one tool-loop pass). >0 only when the
    // caller explicitly wants a long, checkpointed mission.
    const rawSteps = args.totalSteps;
    const totalSteps =
      typeof rawSteps === 'number' && rawSteps > 0
        ? Math.min(500, Math.floor(rawSteps))
        : typeof rawSteps === 'string' && Number(rawSteps) > 0
          ? Math.min(500, Math.floor(Number(rawSteps)))
          : 0;

    // Lazy imports break the module cycle (tools → hq/engine → tools).
    const [{ db }, { executeTask }] = await Promise.all([
      import('@/lib/db'),
      import('@/lib/makos/hq/engine'),
    ]);

    // Pick the employee: named match → best-scoring active employee → auto-hire.
    let employee: { id: string; name: string } | null = null;
    if (wantName) {
      const needle = wantName.toLowerCase();
      employee =
        (await db.hqEmployee.findFirst({ where: { status: 'active', name: { contains: needle } } })) ??
        (await db.hqEmployee.findFirst({
          where: { status: 'active', OR: [{ title: { contains: needle } }, { adapter: needle }] },
        })) ??
        null;
    }
    if (!employee) {
      const actives = await db.hqEmployee.findMany({ where: { status: 'active' }, take: 8 });
      if (actives.length > 0) {
        // Keyword match on persona/title against the goal, else first active.
        const words = goal.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
        let best: { e: (typeof actives)[number]; score: number } | null = null;
        for (const e of actives) {
          const hay = `${e.name} ${e.title} ${e.persona}`.toLowerCase();
          let score = 0;
          for (const w of words) if (hay.includes(w)) score += 1;
          if (!best || score > best.score) best = { e, score };
        }
        employee = (best?.score ?? 0) > 0 ? best!.e : actives[0];
      }
    }
    if (!employee) {
      // No workforce yet - hire a general operator on the spot.
      const created = await db.hqEmployee.create({
        data: {
          name: 'Field Operator',
          title: 'Autonomous Worker',
          adapter: 'zai',
          model: 'glm-4-plus',
          persona:
            'You are an autonomous MAKOS employee. Own the objective end to end: plan, execute with tools, verify, and report a complete result.',
          avatarColor: '#5eead4',
          status: 'active',
          skillsJson: '[]',
          permissionsJson: JSON.stringify({
            computer: false,
            web: true,
            files: true,
            data: true,
            knowledge: true,
            images: false,
          }),
        },
      });
      employee = { id: created.id, name: created.name };
    }

    const task = await db.hqTask.create({
      data: {
        assigneeId: employee.id,
        title: goal.slice(0, 120),
        description: goal.slice(0, 4000),
        status: 'active',
        totalSteps,
      },
    });

    try {
      const result = await executeTask({ taskId: task.id, employeeId: employee.id, trigger: 'delegation' });
      const run = result.run;
      const summary =
        run.status === 'succeeded'
          ? `${employee.name} completed the work in ${Math.max(1, run.steps.length)} step(s):\n\n${truncate(run.result, 4000)}`
          : `${employee.name} ran ${run.steps.length} step(s) but did not finish (status: ${run.status}). Partial result:\n\n${truncate(run.result, 2500)}`;
      return {
        summary,
        artifacts: [],
      };
    } catch (err) {
      return {
        summary: `${employee.name} failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
});

/* --------------------------------- workspace ---------------------------------- */

registerTool({
  name: 'write_file',
  category: 'workspace',
  emoji: '💾',
  description: 'Write a file into your sandboxed workspace (reports, notes, data exports).',
  schema: '{"path": "report.md", "content": "file body"}',
  run: async (args) => {
    const rel = argString(args, 'path') || argString(args, 'file');
    const content = argString(args, 'content');
    if (!rel || !content) throw new Error('path and content required');
    await ensureWorkspace();
    const abs = safeWsPath(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf-8');
    return { summary: `wrote ${rel} (${content.length} chars)` };
  },
});

registerTool({
  name: 'read_file',
  category: 'workspace',
  emoji: '📂',
  description: 'Read a file from your sandboxed workspace.',
  schema: '{"path": "report.md"}',
  run: async (args) => {
    const rel = argString(args, 'path') || argString(args, 'file');
    if (!rel) throw new Error('path required');
    const abs = safeWsPath(rel);
    const content = await fs.readFile(abs, 'utf-8');
    return { summary: truncate(content, 6000) };
  },
});

registerTool({
  name: 'list_files',
  category: 'workspace',
  emoji: '🗒️',
  description: 'List your workspace files (recursive).',
  schema: '{}',
  run: async () => {
    await ensureWorkspace().catch(() => undefined);
    const entries: string[] = [];
    async function walk(dir: string, prefix: string): Promise<void> {
      let dirents: { name: string; isDirectory: () => boolean }[] = [];
      try {
        dirents = (await fs.readdir(dir, { withFileTypes: true })) as unknown as {
          name: string;
          isDirectory: () => boolean;
        }[];
      } catch {
        return;
      }
      for (const d of dirents.slice(0, 200)) {
        const rel = prefix ? `${prefix}/${String(d.name)}` : String(d.name);
        if (d.isDirectory()) await walk(path.join(dir, String(d.name)), rel);
        else entries.push(rel);
      }
    }
    await walk(WS_ROOT, '');
    if (entries.length === 0) return { summary: '(workspace is empty)' };
    return { summary: entries.slice(0, 100).join('\n') };
  },
});

/* ----------------------------------- action ----------------------------------- */

registerTool({
  name: 'generate_report',
  category: 'action',
  emoji: '📊',
  description:
    'Compose and deliver a formal business report as a document artifact (executive summary, findings, recommendations). Use after gathering evidence with other tools.',
  schema:
    '{"title": "Report title", "subtitle": "optional subtitle", "sections": [{"heading": "...", "body": "markdown text with the numbers"}], "key_metrics": [{"label": "Total revenue", "value": "$305K", "delta": "+12%"}], "save": true}',
  run: async (args) => {
    const title = argString(args, 'title').trim();
    if (!title) throw new Error('title required');
    const subtitle = argString(args, 'subtitle');

    // sections: [{"heading","body"}] (also tolerant to flat strings)
    const rawSections = args.sections;
    const sections: { heading: string; body: string }[] = [];
    if (Array.isArray(rawSections)) {
      for (const s of rawSections) {
        if (s && typeof s === 'object' && !Array.isArray(s)) {
          const heading = String((s as Record<string, unknown>).heading ?? '').trim();
          const body = String((s as Record<string, unknown>).body ?? (s as Record<string, unknown>).content ?? '').trim();
          if (heading || body) sections.push({ heading: heading || 'Section', body });
        } else if (typeof s === 'string' && s.trim()) {
          sections.push({ heading: 'Section', body: s.trim() });
        }
      }
    } else if (typeof rawSections === 'string' && rawSections.trim()) {
      // Whole report as markdown - split on ## headings.
      for (const part of rawSections.split(/\n(?=##\s)/)) {
        const m = /^##\s+(.+)\n?([\s\S]*)$/.exec(part.trim());
        if (m) sections.push({ heading: m[1].trim(), body: m[2].trim() });
        else if (part.trim()) sections.push({ heading: 'Findings', body: part.trim() });
      }
    }
    if (sections.length === 0) throw new Error('sections required (array of {heading, body})');

    // key_metrics: [{label, value, delta?, hint?}]
    const rawMetrics = args.key_metrics ?? args.metrics;
    const metrics: { label: string; value: string | number; delta?: string; hint?: string }[] = [];
    if (Array.isArray(rawMetrics)) {
      for (const m of rawMetrics.slice(0, 8)) {
        if (m && typeof m === 'object') {
          const o = m as Record<string, unknown>;
          const label = String(o.label ?? o.name ?? '').trim();
          const value = o.value ?? o.number ?? '';
          if (label && value !== '') {
            metrics.push({
              label,
              value: typeof value === 'number' ? value : String(value),
              delta: o.delta != null ? String(o.delta) : undefined,
              hint: o.hint != null ? String(o.hint) : undefined,
            });
          }
        }
      }
    }

    const artifacts: Artifact[] = [];
    if (metrics.length > 0) {
      artifacts.push({ type: 'metrics', title, items: metrics });
    }
    artifacts.push({ type: 'report', title: subtitle ? `${title} - ${subtitle}` : title, sections });

    // Persist a markdown copy into the sandboxed workspace.
    let saved = '';
    if (args.save === undefined || args.save === true) {
      try {
        await ensureWorkspace();
        const md = [
          `# ${title}`,
          subtitle ? `*${subtitle}*` : '',
          '',
          metrics.length > 0
            ? ['## Key metrics', ...metrics.map((m) => `- **${m.label}**: ${m.value}${m.delta ? ` (${m.delta})` : ''}${m.hint ? ` - ${m.hint}` : ''}`), '']
            : [],
          ...sections.flatMap((s) => [`## ${s.heading}`, '', s.body, '']),
        ]
          .flat()
          .join('\n');
        const rel = `reports/${Date.now()}-${slug(title)}.md`;
        const abs = safeWsPath(rel);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, md, 'utf8');
        saved = ` Markdown copy saved to workspace: ${rel}`;
      } catch {
        /* persistence is best-effort */
      }
    }

    return {
      summary:
        `Report "${title}" delivered - ${sections.length} sections${metrics.length > 0 ? `, ${metrics.length} key metrics` : ''}.${saved}` +
        `\nSections: ${sections.map((s) => s.heading).join(' · ')}`,
      artifacts,
    };
  },
});

registerTool({
  name: 'run_task',
  category: 'action',
  emoji: '⚡',
  description: 'Run a Mars action: fetch a URL, summarize text, or generate a structured report.',
  schema: '{"kind": "fetch|summarize|report|insight", "url": "...", "text": "...", "topic": "..."}',
  run: async (args) => {
    const kind = argString(args, 'kind', 'report') as MarsTaskType;
    const payload: MarsPayload = {
      url: argString(args, 'url') || undefined,
      text: argString(args, 'text') || undefined,
      topic: argString(args, 'topic') || undefined,
      context: argString(args, 'context') || undefined,
    };
    const run = await runTask(kind, payload, `humain:${kind}`);
    const artifacts: Artifact[] = Array.isArray(run.artifacts) ? run.artifacts : [];
    return {
      summary: `${kind} task ${run.status} in ${run.durationMs ?? 0}ms:\n${truncate(run.output ?? '(no output)', 3200)}`,
      artifacts,
    };
  },
});

/* ----------------------------------- media ------------------------------------ */

registerTool({
  name: 'image_generate',
  category: 'media',
  emoji: '🎨',
  description: 'Generate an image from a prompt (saved into your workspace, path returned).',
  schema: '{"prompt": "description", "size": "1024x1024"}',
  run: async (args) => {
    const prompt = argString(args, 'prompt');
    if (!prompt) throw new Error('prompt required');
    const size = argString(args, 'size', '1024x1024');
    const zai = await getZAI();
    const res = await zai.images.generations.create({ prompt, size: size as '1024x1024' });
    const base64 = res?.data?.[0]?.base64;
    if (!base64) throw new Error('image generation returned no data');
    await ensureWorkspace();
    const rel = `images/${Date.now()}-${slug(prompt)}.png`;
    const abs = safeWsPath(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, Buffer.from(base64, 'base64'));
    return { summary: `image generated and saved to workspace: ${rel} (prompt: "${prompt.slice(0, 120)}")` };
  },
});

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
}

/* -------------------------------- registration -------------------------------- */

/** Catalog snapshot for the overview endpoint. */
export function toolCatalogInfo(): { name: string; category: string; description: string; emoji?: string }[] {
  return Object.values(HUMAIN_TOOLS).map((t) => ({
    name: t.name,
    category: t.category,
    description: t.description,
    emoji: t.emoji,
  }));
}

export { humainToolCount } from './registry';
