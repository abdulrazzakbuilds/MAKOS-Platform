/**
 * MAKOS Agents layer - shared execution runtime.
 * PLAN (1 LLM call) → EXECUTE (pure TypeScript tools) → SYNTHESIZE (1 LLM call).
 * Supports optional progress events (streaming endpoint) without changing the
 * synchronous contract.
 */
import { db } from '@/lib/db';
import type {
  AgentId,
  AgentRunResult,
  AgentRunStep,
  AgentStreamEvent,
  Artifact,
  QueryResult,
} from '@/types/makos';
import { chatComplete, chatJSON, chatStream } from '../core/llm';
import { listTablesMeta } from '../mercury/schema';
import { recommendChart } from '../mercury/charts';
import { getAgent } from './registry';
import { TOOLS, plannerToolSpecs, type ToolArgs, type ToolOutput } from './tools';

export interface PlanStep {
  tool?: string;
  args?: ToolArgs;
  reason?: string;
}

export interface PlanShape {
  steps?: PlanStep[];
  chart_intent?: {
    chartType?: string;
    xKey?: string;
    seriesKeys?: string[];
    title?: string;
  };
}

export interface AgentPersona {
  id: AgentId;
  planSystem: string;
  synthesizeSystem: string;
}

/** Optional progress hooks for streaming consumers (additive, default off). */
export interface RunLoopOptions {
  onEvent?: (event: AgentStreamEvent) => void;
}

const STEP_OUTPUT_CAP = 1500;
const SYNTH_CONTEXT_CAP = 6000;

function compactSchema(tables: { name: string; rowCount: number; columns: { name: string; type: string }[]}[]): string {
  if (tables.length === 0) return '(no datasets connected yet)';
  return tables
    .map(
      (t) =>
        `- ${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`
    )
    .join('\n');
}

function toolCatalog(): string {
  return plannerToolSpecs('analyst')
    .concat(plannerToolSpecs('scientist'))
    .filter((tool, i, arr) => arr.findIndex((t) => t.id === tool.id) === i)
    .map((t) => `- ${t.id}: ${t.description} args ${t.schema}`)
    .join('\n');
}

const FALLBACK_STOPWORDS = new Set([
  'show', 'give', 'what', 'which', 'tell', 'make', 'build', 'create', 'please', 'about',
  'from', 'with', 'have', 'does', 'this', 'that', 'than', 'then', 'them', 'there', 'here',
  'into', 'over', 'under', 'some', 'many', 'most', 'more', 'less', 'when', 'where', 'will',
  'would', 'could', 'should', 'company', 'meridian', 'data', 'dataset', 'table', 'list',
  'analyze', 'analysis', 'visualize', 'visualise', 'chart', 'dashboard', 'report', 'trend',
  'summary', 'summarize', 'breakdown', 'across', 'between', 'their', 'using', 'based',
]);

/**
 * Keyword-aware fallback table pick: when the LLM plan call fails (rate limit,
 * malformed JSON), profile the dataset the message actually talks about
 * instead of an arbitrary first table. Shared with the fusion orchestrator.
 */
export function pickFallbackTable(
  message: string,
  tables: { name: string; rowCount: number; columns: { name: string; type: string }[] }[]
): { name: string } | null {
  if (tables.length === 0) return null;
  const words = message
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !FALLBACK_STOPWORDS.has(w));
  if (words.length === 0) return tables[0];
  let best: { name: string; score: number } | null = null;
  for (const t of tables) {
    const hay = `${t.name} ${t.columns.map((c) => c.name).join(' ')}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (t.name.includes(w)) score += 3;
      else if (hay.includes(w)) score += 1;
    }
    if (score > (best?.score ?? 0)) best = { name: t.name, score };
  }
  return best && best.score >= 3 ? best : tables[0];
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function chunkAnswer(text: string): string[] {
  // Kernel streams pre-computed answers in readable slices.
  const chunks: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + 160, text.length);
    if (end < text.length) {
      const slice = text.slice(i, end);
      const lastSpace = slice.lastIndexOf(' ');
      if (lastSpace > 80) end = i + lastSpace + 1;
    }
    chunks.push(text.slice(i, end));
    i = end;
  }
  return chunks;
}

export { chunkAnswer };

/** Execute the full agent loop for one message. */
export async function runAgentLoop(
  persona: AgentPersona,
  message: string,
  sessionId = 'default',
  opts: RunLoopOptions = {}
): Promise<AgentRunResult> {
  const agent = getAgent(persona.id);
  const started = Date.now();
  const emit = (event: AgentStreamEvent): void => {
    if (!opts.onEvent) return;
    try {
      opts.onEvent(event);
    } catch {
      // Progress hooks must never break the run.
    }
  };

  const runRow = await db.agentRun.create({
    data: {
      agentId: persona.id,
      sessionId,
      message: message.slice(0, 2000),
      status: 'running',
    },
  });
  emit({ type: 'meta', agentId: persona.id, runId: runRow.id });

  const allowedTools = new Set((agent?.tools ?? []).map((t) => t.id));

  /* ------------------------------ 1. PLAN ------------------------------ */
  emit({ type: 'stage', name: 'PLAN', status: 'started', detail: 'Composing the tool sequence' });
  const tables = await listTablesMeta();
  const catalog = toolCatalog();

  const plan = await chatJSON<PlanShape>(
    [
      {
        role: 'system',
        content: `${persona.planSystem}

Available tools:
${catalog}

Datasets (SQLite):
${compactSchema(tables)}

Plan a sequence of 1-4 tool steps that best answers the user message. Batch independent work
(e.g. profile + query in one pass). For chart requests include a final build_chart step with a
chartType. Prefer run_query with aggregate SQL for business questions. CRITICAL: every analysis,
metric or visualization question needs at least one data-returning step (run_query aggregate,
build_chart or a mining tool) - list_datasets, profile_dataset or search_knowledge alone NEVER
answer a metric question; use them only as orientation alongside a real data step. When the user
names a period (e.g. "for 2024"), encode it as explicit filters or a WHERE clause in the data step.
Return JSON: {"steps":[{"tool":"<id>","args":{...},"reason":"<short>"}],"chart_intent":{"chartType":"bar|line|pie|scatter|area","xKey":"<column>","seriesKeys":["<column>"],"title":"<title>"}}`,
      },
      { role: 'user', content: message },
    ],
    { maxAttempts: 2 }
  );

  let steps: PlanStep[] = Array.isArray(plan?.steps)
    ? plan.steps.filter((s) => s && typeof s.tool === 'string').slice(0, 4)
    : [];
  const chartIntent = plan?.chart_intent ?? {};

  // Fallback plan when the model returns nothing usable (keyword-aware so the
  // profile lands on the dataset the message is actually about).
  if (steps.length === 0) {
    const fallback: PlanStep[] = [{ tool: 'list_datasets', args: {}, reason: 'fallback' }];
    const target = pickFallbackTable(message, tables);
    if (target) {
      fallback.push({ tool: 'profile_dataset', args: { table: target.name }, reason: 'fallback: keyword match' });
    }
    steps = fallback;
  }
  emit({
    type: 'stage',
    name: 'PLAN',
    status: 'done',
    detail: `${steps.length} step(s): ${steps.map((s) => s.tool).join(' → ')}`,
  });

  /* ------------------------------ 2. EXECUTE ------------------------------ */
  emit({ type: 'stage', name: 'EXECUTE', status: 'started', detail: 'Running tools against the data plane' });
  const stepResults: AgentRunStep[] = [];
  const collectedArtifacts: Artifact[] = [];
  let emittedArtifacts = 0;
  const summaries: string[] = [];
  let lastQuery: QueryResult | null = null;
  const failedSteps: string[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const toolId = String(step.tool);
    const args: ToolArgs = step.args && typeof step.args === 'object' ? { ...step.args } : {};
    const stepStarted = Date.now();

    let status: 'ok' | 'error' = 'ok';
    let outputText = '';

    try {
      if (!TOOLS[toolId]) {
        throw new Error(`Unknown tool "${toolId}".`);
      }
      if (!allowedTools.has(toolId)) {
        throw new Error(`Tool "${toolId}" is not available to this agent.`);
      }

      // Runtime injections for downstream tools.
      if (['build_chart', 'build_dashboard', 'business_summary'].includes(toolId)) {
        if (!args.sql && !args.table && !Array.isArray(args.data) && lastQuery) {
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
      if (output.data && typeof output.data === 'object' && 'columns' in output.data && 'rows' in output.data && 'sql' in (output.data as Record<string, unknown>)) {
        lastQuery = output.data as unknown as QueryResult;
      }
      if (output.artifacts && Array.isArray(output.artifacts)) {
        collectedArtifacts.push(...output.artifacts);
      }
    } catch (err) {
      status = 'error';
      outputText = `Error: ${err instanceof Error ? err.message : String(err)}`;
      failedSteps.push(`${toolId}: ${outputText}`);
    }

    const durationMs = Date.now() - stepStarted;
    const stepRow = await db.agentRunStep.create({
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

    stepResults.push({
      id: stepRow.id,
      index: i,
      tool: toolId,
      input: truncate(JSON.stringify(args ?? {}), 600),
      output: truncate(outputText, STEP_OUTPUT_CAP),
      durationMs,
      status,
    });
    emit({
      type: 'tool',
      step: {
        id: stepRow.id,
        index: i,
        tool: toolId,
        input: truncate(JSON.stringify(args ?? {}), 600),
        output: truncate(outputText, STEP_OUTPUT_CAP),
        durationMs,
        status,
      },
    });
    for (; emittedArtifacts < collectedArtifacts.length; emittedArtifacts++) {
      emit({ type: 'artifact', artifact: collectedArtifacts[emittedArtifacts] });
    }
    summaries.push(`[${toolId} ${status}] ${outputText}`);
  }
  emit({ type: 'stage', name: 'EXECUTE', status: 'done', detail: `${steps.length} step(s) executed` });

  /* ------------------------------ 3. SYNTHESIZE ------------------------------ */
  const context = summaries.join('\n\n').slice(0, SYNTH_CONTEXT_CAP);
  const synthesisMessages = [
    {
      role: 'system' as const,
      content: `${persona.synthesizeSystem}

Tool execution results (JSON-ish):
${context}

${failedSteps.length > 0 ? `Note: these steps failed - acknowledge briefly: ${failedSteps.join('; ')}` : ''}
Answer the user message directly using the results. Reference concrete numbers EXACTLY as they appear in the tool results (data digests, statistics, query outputs) - NEVER invent, estimate or round into figures that are not present above. If a number is missing, say so instead of guessing. Keep it under 250 words.`,
    },
    { role: 'user' as const, content: message },
  ];
  emit({ type: 'stage', name: 'SYNTHESIZE', status: 'started', detail: 'Narrating the findings' });
  let answer = '';
  if (opts.onEvent) {
    // Streaming consumers get token-level deltas from the synthesis channel.
    answer = await chatStream(synthesisMessages, (text) => emit({ type: 'delta', text }));
  }
  if (!answer) {
    answer = await chatComplete(synthesisMessages, {
      fallback: 'The analysis ran, but the synthesis channel glitched - results are attached as artifacts.',
    });
    if (opts.onEvent) {
      for (const chunk of chunkAnswer(answer)) emit({ type: 'delta', text: chunk });
    }
  }
  emit({ type: 'stage', name: 'SYNTHESIZE', status: 'done', detail: 'Answer ready' });

  /* ------------------------------ 4. ARTIFACTS ------------------------------ */
  // Fallback: no artifacts but a query ran → build one from the result + intent.
  if (collectedArtifacts.length === 0 && lastQuery) {
    const rec = recommendChart(`${message} ${chartIntent.chartType ?? ''}`, lastQuery);
    const chartType =
      (['bar', 'line', 'area', 'pie', 'scatter'] as const).find((t) => t === chartIntent.chartType) ??
      (rec.chartType === 'table' ? 'bar' : rec.chartType);
    const xKey = chartIntent.xKey ?? rec.xKey;
    const series =
      chartIntent.seriesKeys && chartIntent.seriesKeys.length > 0
        ? chartIntent.seriesKeys
            .filter((k) => lastQuery!.columns.includes(k))
            .map((k) => ({ key: k, label: k }))
        : rec.series;
    if (xKey) {
      collectedArtifacts.push({
        type: 'chart',
        title: chartIntent.title ?? 'Result visualization',
        chartType,
        xKey,
        series: series.length > 0 ? series : lastQuery.columns.filter((c) => c !== xKey && lastQuery!.rows.some((r) => typeof r[c] === 'number')).slice(0, 3).map((k) => ({ key: k, label: k })),
        data: lastQuery.rows.slice(0, 200).map((r) => {
          const out: Record<string, string | number> = {};
          for (const [k, v] of Object.entries(r)) if (v !== null) out[k] = v;
          return out;
        }),
      });
    } else {
      collectedArtifacts.push({
        type: 'table',
        title: chartIntent.title ?? 'Query result',
        columns: lastQuery.columns,
        rows: lastQuery.rows.slice(0, 100),
        rowCount: lastQuery.rowCount,
      });
    }
  }
  for (; emittedArtifacts < collectedArtifacts.length; emittedArtifacts++) {
    emit({ type: 'artifact', artifact: collectedArtifacts[emittedArtifacts] });
  }

  const durationMs = Date.now() - started;
  await db.agentRun.update({
    where: { id: runRow.id },
    data: {
      answer,
      status: 'done',
      artifactsJson: JSON.stringify(collectedArtifacts),
      durationMs,
    },
  });

  return {
    runId: runRow.id,
    agentId: persona.id,
    answer,
    steps: stepResults,
    artifacts: collectedArtifacts,
    durationMs,
  };
}
