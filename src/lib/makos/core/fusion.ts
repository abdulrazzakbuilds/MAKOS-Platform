/**
 * MAKOS Core - Fusion Orchestrator.
 * The advanced multi-agent intelligence of the unified chat: one natural-language
 * message assembles an agent team (ATLAS the AI Analyst + NOVA the AI Scientist),
 * plans a shared mission across BOTH tool catalogs, executes with per-step agent
 * attribution, streams every artifact live into the conversation, and synthesizes
 * a grounded answer. Iteration is first-class: prior artifacts from the
 * conversation are injected as compact memory so "make it a line chart" works.
 *
 * LLM budget: 1 planning call + 1 streamed synthesis call (≤3 with retry) -
 * execution is pure TypeScript against the Mercury/Venus tool layer.
 */
import { db } from '@/lib/db';
import type {
  AgentId,
  Artifact,
  ChatMessage,
  ChatStreamEvent,
  QueryResult,
} from '@/types/makos';
import { chatJSON, chatStream, chatComplete } from './llm';
import { listTablesMeta } from '../mercury/schema';
import { recommendChart } from '../mercury/charts';
import { AGENTS } from '../agents/registry';
import { TOOLS, type ToolArgs, type ToolOutput } from '../agents/tools';
import { chunkAnswer, pickFallbackTable } from '../agents/runtime';

/* --------------------------------- plan types -------------------------------- */

interface FusionStepPlan {
  agent?: string;
  tool?: string;
  args?: ToolArgs;
  reason?: string;
}

interface FusionPlanShape {
  team?: string[];
  lead?: string;
  steps?: FusionStepPlan[];
  mission?: string;
  chart_intent?: {
    chartType?: string;
    xKey?: string;
    seriesKeys?: string[];
    title?: string;
  };
}

const MAX_STEPS = 5;
const STEP_OUTPUT_CAP = 1500;
const SYNTH_CONTEXT_CAP = 6500;

/* ------------------------------ tool ownership ------------------------------ */

/** tool id → agents that carry it (union powers the fusion mission). */
const TOOL_OWNERS: Map<string, AgentId[]> = (() => {
  const map = new Map<string, AgentId[]>();
  for (const agent of AGENTS) {
    for (const tool of agent.tools) {
      const owners = map.get(tool.id) ?? [];
      owners.push(agent.id);
      map.set(tool.id, owners);
    }
  }
  return map;
})();

const UNION_TOOLS = new Set(TOOL_OWNERS.keys());

/** Merged catalog with agent tags - the planner sees one unified toolbox. */
function fusionCatalog(): string {
  const lines: string[] = [];
  for (const [toolId, owners] of TOOL_OWNERS) {
    const def = TOOLS[toolId];
    if (!def) continue;
    const tag =
      owners.length === 2 ? 'ATLAS+NOVA' : owners[0] === 'analyst' ? 'ATLAS' : 'NOVA';
    lines.push(`- [${tag}] ${toolId}: ${def.schema}`);
  }
  return lines.join('\n');
}

function defaultOwner(toolId: string): AgentId {
  const owners = TOOL_OWNERS.get(toolId);
  if (!owners || owners.length === 0) return 'analyst';
  return owners[0];
}

/* ------------------------------- context memory ------------------------------ */

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Compact digest of artifacts already produced in this conversation. */
function artifactMemory(history: ChatMessage[] | undefined): string {
  if (!Array.isArray(history)) return '(no prior artifacts)';
  const turns = history
    .filter((m) => m.role === 'assistant' && Array.isArray(m.artifacts) && m.artifacts.length > 0)
    .slice(-4);
  if (turns.length === 0) return '(no prior artifacts)';
  const lines = turns.map((m, mi) => {
    const arts = (m.artifacts ?? []).slice(0, 3).map((a, ai) => {
      if (a.type === 'chart') {
        const sample = a.data.slice(0, 2).map((r) => JSON.stringify(r)).join(' | ');
        return `chart#${mi}.${ai} "${a.title}" type=${a.chartType} x=${a.xKey ?? '?'} series=[${a.series
          .map((s) => s.key)
          .join(',')}] rows=${a.data.length} sample=${sample}`;
      }
      if (a.type === 'table') {
        return `table#${mi}.${ai} "${a.title}" cols=[${a.columns.join(',')}] rows=${a.rows.length}`;
      }
      if (a.type === 'metrics') {
        return `metrics#${mi}.${ai} "${a.title}" items=[${a.items.map((i) => i.label).join(',')}]`;
      }
      if (a.type === 'report') {
        return `report#${mi}.${ai} "${a.title}" sections=[${a.sections.map((s) => s.heading).join(';')}]`;
      }
      return `${a.type}#${mi}.${ai} "${a.title}"`;
    });
    return `- assistant turn "${truncate(m.content.replace(/\s+/g, ' '), 70)}" produced: ${arts.join(' ; ')}`;
  });
  return lines.join('\n');
}

function compactSchema(tables: { name: string; rowCount: number; columns: { name: string; type: string }[] }[]): string {
  if (tables.length === 0) return '(no datasets connected yet)';
  return tables
    .map((t) => `- ${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`)
    .join('\n');
}

/* --------------------------------- planner ---------------------------------- */

const FUSION_PLAN_SYSTEM =
  'You are the MAKOS Fusion Orchestrator - the mission planner of the unified chat. ' +
  'One user message arrives; you assemble the best agent team from the MAKOS mesh: ' +
  'ATLAS the AI Analyst (visualization, dashboards, BI) and NOVA the AI Scientist (data mining, ' +
  'statistics, forecasting, machine learning). Both agents share one toolbox (tagged below) and ' +
  'the Mercury data plane with the full Meridian Dynamics Ltd. company ledgers.\n\n' +
  'PLANNING RULES:\n' +
  '1. Assign each step to the agent that owns that craft: chart/dashboard/BI steps → ATLAS; ' +
  'mining/statistics/modeling steps → NOVA; shared tools (run_query, search_knowledge) → either.\n' +
  '2. Compose MULTI-AGENT missions when the request spans crafts - e.g. "cluster employees and ' +
  'visualize the segments" = NOVA kmeans_clustering → ATLAS build_chart; "explain the policy and ' +
  'chart the breaches" = search_knowledge → run_query → build_chart. Single-craft requests stay ' +
  'single-agent.\n' +
  '3. CRITICAL: every metric, analysis or visualization question needs at least one data-returning ' +
  'step (run_query, build_chart, build_dashboard or a mining tool). list_datasets / profile_dataset / ' +
  'search_knowledge alone NEVER answer a metric question - use them only as orientation alongside a real data step.\n' +
  '4. BATCH independent work into one plan (max ' + MAX_STEPS + ' steps). Prefer build_chart with ' +
  'dataset+measures+groupBy over hand-written SQL. When the user names a period, encode explicit filters.\n' +
  '5. ITERATION - two mechanisms, pick the right one:\n' +
  '   a) The message modifies a previous chart whose series/xKey ARE real dataset columns (see memory): ' +
  'plan a NEW build_chart on the remembered dataset with the requested change (chartType, extra series, filters).\n' +
  '   b) The message restyles a chart whose keys are DERIVED or the data is ad-hoc (cluster labels, scores, ' +
  'mining output): plan run_query first to materialize the underlying columns (SELECT + ORDER BY the x axis), ' +
  'then build_chart with ONLY {"chartType","xKey","seriesKeys","title"} and NO dataset/sql/table - the ' +
  'executor automatically charts the preceding query result. NEVER reference derived columns (e.g. "cluster") ' +
  'as groupBy/measures columns on a raw dataset - they do not exist there.\n' +
  '6. For dashboards, one build_dashboard step with 2-4 tiles beats several separate charts.\n\n' +
  'Return JSON: {"team":["analyst"]|["scientist"]|["analyst","scientist"], "lead":"analyst"|"scientist", ' +
  '"mission":"≤8 word mission label", "steps":[{"agent":"analyst"|"scientist","tool":"<id>","args":{...},"reason":"<short>"}], ' +
  '"chart_intent":{"chartType":"bar|line|pie|scatter|area","xKey":"<column>","seriesKeys":["<column>"],"title":"<title>"}}';

/* ------------------------------ fallback plan -------------------------------- */

const VIZ_WORDS = /\b(chart|visuali[sz]|plot|graph|dashboard|pie|bar|line|trend|graph|kpi|break\s?down|distribution)\b/i;
const MINING_WORDS = /\b(cluster|clustering|regression|correlat|outlier|anomal|forecast|predict|classif|statistic|stats|mining|segment|factor|decompos|association)\b/i;

function fallbackPlan(message: string, tables: { name: string; rowCount: number; columns: { name: string; type: string }[] }[]): { steps: FusionStepPlan[]; team: AgentId[]; lead: AgentId } {
  const target = pickFallbackTable(message, tables);
  const steps: FusionStepPlan[] = [];
  let team: AgentId[] = ['analyst'];
  let lead: AgentId = 'analyst';

  if (target) {
    if (MINING_WORDS.test(message) && !VIZ_WORDS.test(message)) {
      team = ['scientist'];
      lead = 'scientist';
      steps.push({ agent: 'scientist', tool: 'descriptive_stats', args: { table: target.name }, reason: 'fallback: mining intent' });
      steps.push({ agent: 'scientist', tool: 'correlation_matrix', args: { table: target.name }, reason: 'fallback: mining intent' });
    } else {
      steps.push({ agent: 'analyst', tool: 'run_query', args: { sql: `SELECT * FROM "${target.name}" LIMIT 100` }, reason: 'fallback: fetch data' });
      steps.push({ agent: 'analyst', tool: 'build_chart', args: { table: target.name, title: `${target.name} overview` }, reason: 'fallback: visualize' });
    }
  } else {
    steps.push({ agent: 'analyst', tool: 'list_datasets', args: {}, reason: 'fallback: orientation' });
  }
  return { steps, team, lead };
}

/* -------------------------------- execution ---------------------------------- */

function isQueryResult(v: unknown): v is QueryResult {
  return (
    !!v &&
    typeof v === 'object' &&
    'columns' in v &&
    'rows' in v &&
    'sql' in v
  );
}

/** Fallback chart artifact from the last query (same contract as the agent runtime). */
function chartArtifactFromQuery(
  message: string,
  query: QueryResult,
  chartIntent: FusionPlanShape['chart_intent']
): Artifact | null {
  const rec = recommendChart(`${message} ${chartIntent?.chartType ?? ''}`, query);
  const chartType =
    (['bar', 'line', 'area', 'pie', 'scatter'] as const).find((t) => t === chartIntent?.chartType) ??
    (rec.chartType === 'table' ? 'bar' : rec.chartType);
  const xKey = chartIntent?.xKey ?? rec.xKey;
  if (!xKey) {
    return {
      type: 'table',
      title: chartIntent?.title ?? 'Query result',
      columns: query.columns,
      rows: query.rows.slice(0, 100),
      rowCount: query.rowCount,
    };
  }
  const series =
    chartIntent?.seriesKeys && chartIntent.seriesKeys.length > 0
      ? chartIntent.seriesKeys
          .filter((k) => query.columns.includes(k))
          .map((k) => ({ key: k, label: k }))
      : rec.series.length > 0
        ? rec.series
        : query.columns
            .filter((c) => c !== xKey && query.rows.some((r) => typeof r[c] === 'number'))
            .slice(0, 3)
            .map((k) => ({ key: k, label: k }));
  return {
    type: 'chart',
    title: chartIntent?.title ?? 'Result visualization',
    chartType,
    xKey,
    series,
    data: query.rows.slice(0, 200).map((r) => {
      const out: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(r)) if (v !== null) out[k] = v;
      return out;
    }),
  };
}

const TOOL_LABELS: Record<string, string> = {
  run_query: 'Mercury SQL execution',
  build_chart: 'Chart construction',
  build_dashboard: 'Dashboard composition',
  search_knowledge: 'Venus knowledge retrieval',
  list_datasets: 'Dataset registry scan',
  profile_dataset: 'Dataset profiling',
  descriptive_stats: 'Descriptive statistics',
  correlation_matrix: 'Correlation analysis',
  kmeans_clustering: 'K-means clustering',
  hierarchical_clustering: 'Hierarchical clustering',
  dbscan_clustering: 'DBSCAN density clustering',
  linear_regression: 'OLS regression',
  logistic_regression: 'Logistic regression',
  decision_tree: 'CART decision tree',
  knn_classifier: 'k-NN classification',
  naive_bayes: 'Naive Bayes classification',
  apriori_rules: 'Association rule mining',
  pca_analysis: 'PCA dimensionality reduction',
  outlier_detection: 'Outlier detection',
  forecast_trend: 'Trend forecasting',
  hypothesis_testing: 'Hypothesis testing',
  time_series_decomposition: 'Time-series decomposition',
  feature_engineering: 'Feature engineering',
  business_summary: 'Business intelligence summary',
  scientific_report: 'Scientific report drafting',
  inspect_schema: 'Schema inspection',
};

function toolLabel(toolId: string): string {
  return TOOL_LABELS[toolId] ?? toolId.replace(/_/g, ' ');
}

const SYNTHESIS_SYSTEM =
  'You are the MAKOS Fusion Orchestrator narrating a completed multi-agent mission for the unified chat. ' +
  'ATLAS (AI Analyst) handled visualization & BI; NOVA (AI Scientist) handled data mining & statistics. ' +
  'Reference concrete numbers EXACTLY as they appear in the tool results - NEVER invent, estimate or round ' +
  'into figures that are not present. When a visual was produced, describe what it shows in one line so the ' +
  'chart panel below the answer has context. Attribute work naturally when the mission was multi-agent ' +
  '(e.g. "NOVA found 3 clusters… ATLAS charted them below"). If steps failed, acknowledge briefly. ' +
  'Structure: direct answer first, then the supporting numbers, then one next-step recommendation. ' +
  'Under 250 words. No markdown tables.';

/* --------------------------------- orchestrator ------------------------------- */

/** Final result of a fusion mission (for direct consumers of the generator). */
export interface FusionResult {
  answer: string;
  artifacts: Artifact[];
  team: AgentId[];
  lead: AgentId;
  runId: string;
  durationMs: number;
}

/**
 * The fusion mission runner. Yields the full ChatStreamEvent choreography:
 * team → plan → step-start/step-end → artifact → delta → done.
 */
export async function* runFusion(
  message: string,
  history: ChatMessage[] | undefined,
  sessionId = 'default'
): AsyncGenerator<ChatStreamEvent, FusionResult> {
  const started = Date.now();
  const tables = await listTablesMeta();

  /* ------------------------------ 1. PLAN ------------------------------ */
  const memory = artifactMemory(history);
  const chatContext = (history ?? [])
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'USER' : 'MAKOS'}: ${truncate(m.content.replace(/\s+/g, ' '), 140)}`)
    .join('\n');

  let plan: FusionPlanShape | null = null;
  try {
    plan = await chatJSON<FusionPlanShape>(
      [
        {
          role: 'system',
          content: `${FUSION_PLAN_SYSTEM}

Unified toolbox (agent-tagged):
${fusionCatalog()}

Datasets (Mercury data plane):
${compactSchema(tables)}

Prior artifacts in this conversation (iteration memory):
${memory}`,
        },
        {
          role: 'user',
          content: `${chatContext ? `Recent conversation:\n${chatContext}\n\n` : ''}New message: ${message}`,
        },
      ],
      { maxAttempts: 2 }
    );
  } catch (err) {
    console.error('[makos:fusion] plan call failed:', err instanceof Error ? err.message : err);
  }

  let steps = (plan?.steps ?? [])
    .filter((s) => s && typeof s.tool === 'string' && UNION_TOOLS.has(String(s.tool)))
    .slice(0, MAX_STEPS);
  const chartIntent = plan?.chart_intent ?? {};

  if (steps.length === 0) {
    const fb = fallbackPlan(message, tables);
    steps = fb.steps;
  }

  // Resolve agent attribution per step.
  const resolved = steps.map((s) => {
    const toolId = String(s.tool);
    const agent: AgentId =
      s.agent === 'scientist' || s.agent === 'analyst' ? s.agent : defaultOwner(toolId);
    return { toolId, agent, args: (s.args && typeof s.args === 'object' ? { ...s.args } : {}) as ToolArgs, reason: s.reason ?? '' };
  });

  const team: AgentId[] = [...new Set(resolved.map((s) => s.agent))];
  const lead: AgentId =
    plan?.lead === 'scientist' || plan?.lead === 'analyst'
      ? plan.lead
      : (team[0] ?? 'analyst');
  const mission =
    typeof plan?.mission === 'string' && plan.mission.trim()
      ? plan.mission.trim().slice(0, 60)
      : truncate(message.replace(/\s+/g, ' '), 60);

  yield { type: 'team', agents: team, lead, mission };
  yield {
    type: 'plan',
    steps: resolved.map((s) => ({ agent: s.agent, tool: s.toolId, reason: s.reason })),
  };

  /* ------------------------------ 2. EXECUTE ------------------------------ */
  // One AgentRun row attributed to the lead agent keeps run history compatible.
  const runRow = await db.agentRun.create({
    data: {
      agentId: lead,
      sessionId,
      message: message.slice(0, 2000),
      status: 'running',
    },
  });

  const collectedArtifacts: Artifact[] = [];
  const artifactOwners: AgentId[] = [];
  const summaries: string[] = [];
  const failedSteps: string[] = [];
  let lastQuery: QueryResult | null = null;

  for (let i = 0; i < resolved.length; i++) {
    const { toolId, agent, args } = resolved[i];
    yield { type: 'step-start', index: i, agent, tool: toolId, label: toolLabel(toolId) };

    const stepStarted = Date.now();
    let status: 'ok' | 'error' = 'ok';
    let outputText = '';

    try {
      // Runtime injections (same contract as the agent runtime).
      if (['build_chart', 'build_dashboard', 'business_summary'].includes(toolId)) {
        if (!args.sql && !args.table && !Array.isArray(args.data) && !args.dataset && lastQuery) {
          args.data = lastQuery.rows.slice(0, 200);
          args.columns = lastQuery.columns;
        }
        if (!args.question) args.question = message;
      }
      if (toolId === 'scientific_report' && !args.context) {
        args.context = summaries.join('\n\n').slice(0, 3000);
      }

      const output: ToolOutput = await TOOLS[toolId].run(args);
      outputText = output.summary;
      if (isQueryResult(output.data)) lastQuery = output.data;
      if (Array.isArray(output.artifacts)) {
        for (const art of output.artifacts) {
          collectedArtifacts.push(art);
          artifactOwners.push(agent);
        }
      }
    } catch (err) {
      status = 'error';
      outputText = `Error: ${err instanceof Error ? err.message : String(err)}`;
      failedSteps.push(`${toolId}: ${outputText}`);
    }

    const durationMs = Date.now() - stepStarted;

    try {
      await db.agentRunStep.create({
        data: {
          runId: runRow.id,
          idx: i,
          tool: toolId,
          input: truncate(JSON.stringify(args ?? {}), 600),
          output: truncate(outputText, STEP_OUTPUT_CAP),
          durationMs,
          status,
        },
      });
    } catch {
      // Telemetry must never break the mission.
    }

    yield {
      type: 'step-end',
      index: i,
      agent,
      tool: toolId,
      status,
      detail: truncate(outputText, 400),
      durationMs,
    };
    summaries.push(`[${toolId} ${status}] (by ${agent === 'analyst' ? 'ATLAS' : 'NOVA'}) ${outputText}`);
  }

  // Emit artifacts collected so far (agent-attributed).
  for (let ai = 0; ai < collectedArtifacts.length; ai++) {
    yield { type: 'artifact', artifact: collectedArtifacts[ai], fromAgent: artifactOwners[ai] };
  }

  /* ------------------------------ 3. SYNTHESIZE ------------------------------ */
  const context = summaries.join('\n\n').slice(0, SYNTH_CONTEXT_CAP);
  const synthesisMessages = [
    {
      role: 'system' as const,
      content: `${SYNTHESIS_SYSTEM}

Mission: ${mission} (team: ${team.map((a) => (a === 'analyst' ? 'ATLAS' : 'NOVA')).join(' + ')})
Tool execution results (JSON-ish):
${context}

${failedSteps.length > 0 ? `Note: these steps failed - acknowledge briefly: ${failedSteps.join('; ')}` : ''}`,
    },
    { role: 'user' as const, content: message },
  ];

  let answer = '';
  try {
    // Stream the synthesis token-by-token through a push-pull queue.
    const items: string[] = [];
    let waiter: (() => void) | null = null;
    let closed = false;
    const push = (text: string) => {
      items.push(text);
      const w = waiter;
      waiter = null;
      w?.();
    };
    const close = () => {
      closed = true;
      const w = waiter;
      waiter = null;
      w?.();
    };
    const chained = chatStream(synthesisMessages, (d) => push(d)).finally(() => close());
    for (;;) {
      while (items.length > 0) {
        const delta = items.shift() as string;
        answer += delta;
        yield { type: 'delta', text: delta };
      }
      if (closed) break;
      await new Promise<void>((resolve) => {
        waiter = resolve;
      });
    }
    await chained;
  } catch (err) {
    console.error('[makos:fusion] synthesis stream failed:', err instanceof Error ? err.message : err);
  }

  if (!answer) {
    answer = await chatComplete(synthesisMessages, {
      fallback:
        collectedArtifacts.length > 0
          ? 'The mission completed - the results are attached as interactive artifacts below.'
          : 'The mission ran, but the synthesis channel glitched. Try rephrasing the request.',
    });
    for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
  }

  /* ------------------------------ 4. ARTIFACTS ------------------------------ */
  // Fallback: a query ran but nothing visual came back → chart it.
  if (collectedArtifacts.length === 0 && lastQuery) {
    const art = chartArtifactFromQuery(message, lastQuery, chartIntent);
    if (art) {
      collectedArtifacts.push(art);
      artifactOwners.push(lead);
      yield { type: 'artifact', artifact: art, fromAgent: lead };
    }
  }

  const durationMs = Date.now() - started;
  try {
    await db.agentRun.update({
      where: { id: runRow.id },
      data: {
        answer,
        status: 'done',
        artifactsJson: JSON.stringify(collectedArtifacts),
        durationMs,
      },
    });
  } catch {
    // Persistence failures never break the stream.
  }

  return { answer, artifacts: collectedArtifacts, team, lead, runId: runRow.id, durationMs };
}

/** Reusable chart-artifact builder for non-fusion planes (Mercury in-chat viz). */
export { chartArtifactFromQuery };
