/**
 * HUMAIN tool registry — the master agent's hands.
 * Every plane of the MAKOS kernel is exposed as a tool: Mercury (data/SQL),
 * Venus (knowledge), Mars (actions), the ATLAS/NOVA specialist mesh, the
 * enterprise fleet, live web intelligence, and HUMAIN's own memory + skills.
 */
import { getZAI } from '@/lib/makos/core/llm';
import { listTablesMeta } from '@/lib/makos/mercury/schema';
import { runQuery, guardSql } from '@/lib/makos/mercury/engine';
import { search as knowledgeSearch } from '@/lib/makos/venus/retrieval';
import { addDoc } from '@/lib/makos/venus/indexer';
import { runTask } from '@/lib/makos/mars/runner';
import { TOOLS as AGENT_TOOLS, type ToolArgs, type ToolOutput } from '@/lib/makos/agents/tools';
import { runAnalyst } from '@/lib/makos/agents/analyst';
import { runScientist } from '@/lib/makos/agents/scientist';
import { getFleetOverview } from './fleet';
import { listMemories, saveMemory, listSkills, saveSkill, bumpSkillUsage } from './memory';
import type { Artifact, FleetTenant } from '@/types/makos';

export interface HumainTool {
  id: string;
  description: string;
  schema: string; // compact arg description for the planner
  category: 'data' | 'viz' | 'mining' | 'knowledge' | 'web' | 'action' | 'memory' | 'fleet' | 'system';
  run: (args: ToolArgs) => Promise<ToolOutput>;
}

const NO_ARGS = '{}';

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

/* ------------------------------ Mercury bridge ------------------------------ */

async function datasetDigest(): Promise<string> {
  const tables = await listTablesMeta();
  if (tables.length === 0) return '(no datasets connected)';
  return tables
    .map(
      (t) =>
        `- ${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`
    )
    .join('\n');
}

export { datasetDigest };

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
    columns: result.columns.slice(0, 12),
    rows: result.rows.slice(0, 50),
    rowCount: result.rowCount,
  };
}

/* ------------------------------- web bridge --------------------------------- */

interface SearchItem {
  url: string; name: string; snippet: string; host_name: string; rank: number; date: string;
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------ fleet helpers ------------------------------- */

function tenantLine(t: FleetTenant): string {
  return (
    `${t.code} ${t.name} [${t.tier}/${t.status}] ${t.sector} · ${t.region} · health ${t.healthScore} · ` +
    `${t.agentsCount} agents · ${t.modelsCount} models · $${Math.round(t.monthlySpend).toLocaleString('en-US')}/mo · ` +
    `${t.incidents30d} incidents/30d · uptime ${t.uptimePct}% · ${t.dataVolumeGb.toLocaleString('en-US')}GB · ${t.primaryUse}`
  );
}

/* -------------------------------- registry ---------------------------------- */

export const HUMAIN_TOOLS: Record<string, HumainTool> = {
  /* ── system ── */
  system_status: {
    id: 'system_status',
    category: 'system',
    description: 'Live kernel telemetry: plane statuses, loads, totals, uptime.',
    schema: NO_ARGS,
    run: async () => {
      // Lazy import: the kernel imports this module — avoid a static cycle.
      const { getSystemStatus } = await import('@/lib/makos/core/kernel');
      const status = await getSystemStatus();
      const lines = status.planes.map(
        (p) => `- ${p.name}: ${p.status} (load ${Math.round(p.load * 100)}%) — ${p.metrics
          .map((m) => `${m.label} ${m.value}`)
          .join(', ')}`
      );
      const summary = `Uptime ${Math.floor(status.uptimeSec / 60)}m. ${status.totals.queries} queries · ${status.totals.documents} docs · ${status.totals.agentRuns} agent runs · ${status.totals.tasks} tasks.\n${lines.join('\n')}`;
      return { summary };
    },
  },

  /* ── Mercury: data ── */
  list_datasets: {
    id: 'list_datasets',
    category: 'data',
    description: 'List every connected dataset with full column schema.',
    schema: NO_ARGS,
    run: async () => ({ summary: await datasetDigest() }),
  },
  sql_query: {
    id: 'sql_query',
    category: 'data',
    description:
      'Run a read-only SQL SELECT against any connected dataset. Guard: single statement, SELECT/WITH only.',
    schema: '{sql: string}',
    run: async (args) => {
      const sql = argString(args, 'sql');
      if (!sql.trim()) return { summary: 'error: empty sql' };
      try {
        const guarded = guardSql(sql);
        const result = await runQuery(guarded, { sourceName: 'humain' });
        return {
          summary: `${result.rowCount} rows in ${result.durationMs}ms — columns: ${result.columns.join(', ')}\nFirst rows: ${truncate(
            JSON.stringify(result.rows.slice(0, 12)),
            1600
          )}`,
          data: result,
          artifacts: [tableArtifact('Query result', result)],
        };
      } catch (err) {
        return { summary: `SQL rejected: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  },
  profile_dataset: {
    id: 'profile_dataset',
    category: 'data',
    description: 'Profile a dataset: nulls, distincts, distributions, top values.',
    schema: '{table: string}',
    run: (args) => delegate('profile_dataset', args),
  },

  /* ── ATLAS: visualization ── */
  create_visualization: {
    id: 'create_visualization',
    category: 'viz',
    description:
      'Build a chart (ATLAS-grade) from a dataset: bar, line, area, pie, donut, scatter, stacked/grouped bar, radar, treemap, funnel, gauge, waterfall, heatmap, histogram, boxplot.',
    schema: '{table: string, chart_type: string, group_by?: string, measure?: string (column+agg e.g. "sum:revenue"), x_key?: string, y_key?: string, title?: string, limit?: number}',
    run: (args) => delegate('build_chart', args),
  },
  build_dashboard: {
    id: 'build_dashboard',
    category: 'viz',
    description: 'Assemble a full multi-chart executive dashboard from one goal (ATLAS).',
    schema: '{table: string, goal: string}',
    run: (args) => delegate('build_dashboard', args),
  },

  /* ── NOVA: mining ── */
  data_mining: {
    id: 'data_mining',
    category: 'mining',
    description:
      'Run a data-mining algorithm (NOVA-grade): kmeans_clustering, hierarchical_clustering, dbscan_clustering, linear_regression, logistic_regression, correlation_matrix, descriptive_stats, forecast_trend, outlier_detection, pca_analysis, decision_tree, knn_classifier, naive_bayes, apriori_rules, hypothesis_testing, time_series_decomposition, feature_engineering.',
    schema: '{algorithm: string, table: string, params?: object (e.g. k, target, features, periods, method)}',
    run: (args) => {
      const algo = argString(args, 'algorithm').trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (!algo || !(algo in AGENT_TOOLS)) {
        return Promise.resolve({
          summary: `Unknown algorithm "${algo}". Available: ${Object.keys(AGENT_TOOLS).filter((k) => !['list_datasets', 'inspect_schema', 'run_query', 'search_knowledge', 'business_summary', 'scientific_report'].includes(k)).join(', ')}`,
        });
      }
      return delegate(algo, args);
    },
  },

  /* ── Venus: knowledge ── */
  knowledge_search: {
    id: 'knowledge_search',
    category: 'knowledge',
    description: 'Hybrid retrieval (BM25+TFIDF→RRF) over company policies, reports and docs.',
    schema: '{query: string, top_k?: number}',
    run: async (args) => {
      const query = argString(args, 'query');
      const hits = await knowledgeSearch(query, argNumber(args, 'top_k', 5));
      if (hits.length === 0) return { summary: 'No knowledge chunks matched.' };
      const summary = hits
        .map((h, i) => `[${i + 1}] ${h.docTitle} (score ${h.score.toFixed(3)}): ${truncate(h.text, 500)}`)
        .join('\n---\n');
      return { summary };
    },
  },
  knowledge_add: {
    id: 'knowledge_add',
    category: 'knowledge',
    description: 'Ingest a new document into the knowledge base (indexed immediately). Use when the operator asks to build/save knowledge.',
    schema: '{title: string, content: string}',
    run: async (args) => {
      const title = argString(args, 'title').trim();
      const content = argString(args, 'content').trim();
      if (!title || !content) return { summary: 'error: title and content required' };
      const doc = await addDoc(title, content.slice(0, 40_000), 'humain');
      return { summary: `Indexed "${doc.title}" — ${doc.chunkCount} chunks now searchable.` };
    },
  },

  /* ── live web ── */
  web_search: {
    id: 'web_search',
    category: 'web',
    description: 'Live web search (real results, ranked, with snippets + dates).',
    schema: '{query: string, num?: number (default 8)}',
    run: async (args) => {
      const query = argString(args, 'query');
      if (!query.trim()) return { summary: 'error: empty query' };
      try {
        const zai = await getZAI();
        const results = (await zai.functions.invoke('web_search', {
          query,
          num: argNumber(args, 'num', 8),
        })) as unknown as SearchItem[];
        if (!Array.isArray(results) || results.length === 0) return { summary: 'No results.' };
        const summary = results
          .map((r, i) => `[${i + 1}] ${r.name} — ${r.host_name}${r.date ? ` (${r.date.slice(0, 10)})` : ''}\n${r.snippet}\n${r.url}`)
          .join('\n\n');
        return { summary: truncate(summary, 4000) };
      } catch (err) {
        return { summary: `web_search failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  },
  web_read: {
    id: 'web_read',
    category: 'web',
    description: 'Fetch and read a web page (full text extraction from URL).',
    schema: '{url: string}',
    run: async (args) => {
      const url = argString(args, 'url');
      if (!/^https?:\/\//i.test(url)) return { summary: 'error: valid http(s) url required' };
      try {
        const zai = await getZAI();
        const page = (await zai.functions.invoke('page_reader', { url })) as unknown as {
          data?: { title?: string; html?: string; publishedTime?: string };
        };
        const title = page?.data?.title ?? url;
        const text = htmlToText(page?.data?.html ?? '');
        if (!text) return { summary: `Read "${title}" but extracted no text (likely JS-rendered or blocked).` };
        return {
          summary: `PAGE: ${title}${page?.data?.publishedTime ? ` (${page.data.publishedTime.slice(0, 10)})` : ''}\n${truncate(text, 6000)}`,
        };
      } catch (err) {
        return { summary: `web_read failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  },

  /* ── Mars: actions ── */
  run_task: {
    id: 'run_task',
    category: 'action',
    description:
      'Execute a Mars action: fetch a URL, summarize long text, or generate a structured report artifact.',
    schema: '{type: "fetch"|"summarize"|"report"|"insight", input: string (url / text / topic)}',
    run: async (args) => {
      const type = argString(args, 'type', 'report');
      const input = argString(args, 'input') || argString(args, 'topic') || argString(args, 'url') || argString(args, 'text');
      if (!['fetch', 'summarize', 'report', 'insight'].includes(type)) {
        return { summary: 'error: type must be fetch|summarize|report|insight' };
      }
      const payload: Record<string, string> =
        type === 'fetch' ? { url: input } : type === 'summarize' ? { text: input } : { topic: input };
      const task = await runTask(type as 'fetch' | 'summarize' | 'report' | 'insight', payload);
      return {
        summary: truncate(task.output ?? `task ${task.status}`, 3000),
        artifacts: Array.isArray(task.artifacts) ? task.artifacts : [],
      };
    },
  },

  /* ── memory & skills ── */
  memory_save: {
    id: 'memory_save',
    category: 'memory',
    description:
      'Persist a durable memory (fact, preference, insight) to long-term store. Use for anything worth recalling in future sessions.',
    schema: '{content: string, scope?: "operator"|"company"|"fleet"|"mission", kind?: "fact"|"preference"|"profile"|"insight", tags?: string[]}',
    run: async (args) => {
      const content = argString(args, 'content').trim();
      if (!content) return { summary: 'error: empty memory' };
      const entry = await saveMemory({
        content,
        scope: argString(args, 'scope', 'operator'),
        kind: argString(args, 'kind', 'fact'),
        tags: Array.isArray(args.tags) ? (args.tags as unknown[]).map(String) : [],
        importance: 0.7,
      });
      return { summary: `Memory saved [${entry.scope}/${entry.kind}]: ${truncate(entry.content, 200)}` };
    },
  },
  memory_search: {
    id: 'memory_search',
    category: 'memory',
    description: 'Search HUMAIN long-term memory.',
    schema: '{query: string}',
    run: async (args) => {
      const all = await listMemories();
      const q = argString(args, 'query').toLowerCase();
      const words = q.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
      const hits = all.filter((m) => {
        const hay = `${m.content} ${m.tags.join(' ')} ${m.scope} ${m.kind}`.toLowerCase();
        return words.some((w) => hay.includes(w));
      });
      if (hits.length === 0) return { summary: 'No memories matched.' };
      return { summary: hits.map((m) => `- [${m.scope}/${m.kind}] ${m.content}`).join('\n') };
    },
  },
  skill_create: {
    id: 'skill_create',
    category: 'memory',
    description:
      'Create a reusable skill (procedural memory) from the current mission so future runs can apply it directly.',
    schema: '{name: string, description: string, steps: string[], tools?: string[]}',
    run: async (args) => {
      const name = argString(args, 'name').trim();
      const steps = Array.isArray(args.steps) ? (args.steps as unknown[]).map(String) : [];
      if (!name || steps.length === 0) return { summary: 'error: name and steps required' };
      const skill = await saveSkill({
        name,
        description: argString(args, 'description'),
        steps,
        tools: Array.isArray(args.tools) ? (args.tools as unknown[]).map(String) : [],
        origin: 'self',
      });
      return { summary: `Skill "${skill.name}" created (/${skill.slug}) — ${skill.steps.length} steps.` };
    },
  },
  skill_list: {
    id: 'skill_list',
    category: 'memory',
    description: 'List all known skills with usage counts.',
    schema: NO_ARGS,
    run: async () => {
      const skills = await listSkills();
      if (skills.length === 0) return { summary: 'No skills yet.' };
      return {
        summary: skills
          .map((s) => `- /${s.slug} "${s.name}" (${s.origin}, used ${s.usageCount}x): ${s.description}`)
          .join('\n'),
      };
    },
  },

  /* ── enterprise fleet ── */
  fleet_status: {
    id: 'fleet_status',
    category: 'fleet',
    description:
      'Live status of the 50 enterprise AI company tenants MAKOS operates — health, agents, spend, incidents. Optional sector/tier/status filters.',
    schema: '{sector?: string, tier?: "flagship"|"scale"|"growth"|"pilot", status?: "active"|"deploying"|"pausing"|"incident"}',
    run: async (args) => {
      const { kpis, tenants } = await getFleetOverview();
      const sector = argString(args, 'sector');
      const tier = argString(args, 'tier');
      const status = argString(args, 'status');
      const filtered = tenants.filter(
        (t) =>
          (!sector || t.sector === sector) &&
          (!tier || t.tier === tier) &&
          (!status || t.status === status)
      );
      const kpiLine =
        `Fleet KPIs — ${kpis.tenants} tenants · ${kpis.active} active · ${kpis.incidents} incidents · ` +
        `avg health ${kpis.avgHealth} · $${Math.round(kpis.totalSpend / 1000)}K/mo spend · $${Math.round(kpis.totalMrr / 1000)}K MRR · ` +
        `${kpis.totalAgents} agents · ${kpis.totalModels} models · ${kpis.totalDataGb.toLocaleString('en-US')}GB`;
      const list = filtered.length > 0 ? filtered.map(tenantLine).join('\n') : '(no tenants match filters)';
      const full = `${kpiLine}\n${list}`;
      const hint =
        filtered.length > 12
          ? '\n(long list truncated — page through with sector/tier/status filters; the KPIs above already cover the fleet totals)'
          : '';
      return { summary: truncate(full, 5000) + hint };
    },
  },

  /* ── specialist sub-agents ── */
  dispatch_agent: {
    id: 'dispatch_agent',
    category: 'action',
    description:
      'Delegate a complete mission to a specialist sub-agent and get its full result (answer + artifacts): agent "atlas" (AI Analyst — dashboards, BI narratives) or "nova" (AI Scientist — full mining pipeline, statistical rigor). Use for deep end-to-end analysis.',
    schema: '{agent: "atlas"|"nova", message: string}',
    run: async (args) => {
      const agent = argString(args, 'agent').toLowerCase();
      const message = argString(args, 'message');
      if (!message.trim()) return { summary: 'error: message required' };
      if (agent !== 'atlas' && agent !== 'nova') {
        return { summary: 'error: agent must be "atlas" or "nova"' };
      }
      const result =
        agent === 'atlas'
          ? await runAnalyst(message, 'humain')
          : await runScientist(message, 'humain');
      const steps = result.steps
        .map((s) => `${s.tool}(${truncate(s.input, 60)}) → ${s.status} in ${s.durationMs}ms`)
        .join('\n');
      return {
        summary: `${agent.toUpperCase()} completed in ${result.durationMs}ms via ${result.steps.length} steps.\n${steps}\n\nANSWER: ${truncate(result.answer, 2200)}`,
        artifacts: result.artifacts,
      };
    },
  },
};

/** Delegate to an existing kernel agent tool (ATLAS/NOVA toolset). */
async function delegate(toolId: string, args: ToolArgs): Promise<ToolOutput> {
  const tool = AGENT_TOOLS[toolId];
  if (!tool) return { summary: `Unknown kernel tool ${toolId}` };
  return tool.run(args);
}

/** Apply a skill: bump usage and return its procedure steps. */
export async function applySkill(slug: string): Promise<string[] | null> {
  const skills = await listSkills();
  const skill = skills.find((s) => s.slug === slug || s.name.toLowerCase() === slug.toLowerCase());
  if (!skill) return null;
  await bumpSkillUsage(skill.slug);
  return skill.steps;
}

export function humainToolCatalog(): string {
  return Object.values(HUMAIN_TOOLS)
    .map((t) => `- ${t.id} [${t.category}]: ${t.description} args ${t.schema}`)
    .join('\n');
}
