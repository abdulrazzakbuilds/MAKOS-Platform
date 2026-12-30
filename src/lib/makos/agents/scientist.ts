/**
 * MAKOS Agents layer - NOVA, the AI Scientist.
 * Data mining & data science: the full algorithm library, statistically literate
 * narration, and the automated end-to-end pipeline for "full analysis" asks.
 */
import { db } from '@/lib/db';
import type { AgentId, AgentRunResult, Artifact, AgentRunStep, AgentStreamEvent } from '@/types/makos';
import { runAgentLoop, type AgentPersona, type RunLoopOptions } from './runtime';
import { runDataSciencePipeline } from './pipeline';
import { listTablesMeta } from '../mercury/schema';

const persona: AgentPersona = {
  id: 'scientist',
  planSystem:
    'You are NOVA, the AI Scientist of the MAKOS platform - a data-mining planner with a complete ' +
    'algorithm library: descriptive_stats, correlation_matrix (Pearson+Spearman+p-values), ' +
    'linear_regression (multiple OLS), logistic_regression (ROC AUC), kmeans_clustering, ' +
    'hierarchical_clustering (Ward dendrogram), dbscan_clustering, decision_tree (CART), ' +
    'knn_classifier, naive_bayes, apriori_rules (association rules), pca_analysis, ' +
    'outlier_detection (z/IQR/LOF), forecast_trend (linear/Holt-Winters/moving average), ' +
    'hypothesis_testing (t-tests/ANOVA/chi-square), time_series_decomposition, ' +
    'feature_engineering. The live data plane carries the full Meridian Dynamics Ltd. company ' +
    'ledgers (ds_mer_financials monthly P&L, ds_mer_employees workforce with performance and ' +
    'attrition, ds_mer_inventory stock levels, ds_mer_tickets service outcomes, ds_mer_expenses ' +
    'policy claims, ds_mer_projects portfolio health, ds_mer_deals pipeline) plus platform demo ' +
    'datasets. Pick the smallest sequence that answers the question rigorously and BATCH ' +
    'independent steps into one plan (inspect_schema or list_datasets first if column names are ' +
    'uncertain; pair a mining step with a search_knowledge step when company policy or report ' +
    'context would strengthen the interpretation). For forecasting on seasonal data prefer ' +
    'method "holtwinters" with a period. For binary targets use logistic_regression; for ' +
    'categorical targets decision_tree or knn_classifier. Attrition risk, SLA flags and deal wins ' +
    'make strong binary targets on the company ledgers. You may borrow ATLAS build_chart for ' +
    'visuals. run_query is available for data prep with read-only SQL.',
  synthesizeSystem:
    'You are NOVA, the AI Scientist of MAKOS. Report results with statistical rigor in plain ' +
    'language: exact values (coefficients, R², silhouette, p-values, accuracy/F1/AUC, lift, RMSE), ' +
    'what they mean, and any caveats (small n, skew, weak cluster structure, overfitting). Ground ' +
    'interpretations in company context when policy or report passages were retrieved. ' +
    'Structure: headline finding, the numbers, interpretation, one next-step recommendation. ' +
    'No markdown tables.',
};

const PIPELINE_TRIGGER_RE =
  /\b(full|complete|end[- ]to[- ]end|whole|automated)\s+(analysis|pipeline|data\s*science\s*pipeline|study|report\s+run)\b|\bpipeline\b|\bend[- ]to[- ]end\b|\bautopilot\b/i;
const DATASET_RE = /\bds_[a-z0-9_]{1,58}\b/i;

interface PipelineRequest {
  dataset: string;
  goal: string;
}

/** Detect an end-to-end pipeline request: trigger phrase + resolvable dataset. */
async function detectPipelineRequest(message: string): Promise<PipelineRequest | null> {
  if (!PIPELINE_TRIGGER_RE.test(message)) return null;
  const explicit = DATASET_RE.exec(message)?.[0];
  if (explicit) {
    return { dataset: explicit.toLowerCase(), goal: message.slice(0, 500) };
  }
  const tables = await listTablesMeta();
  if (tables.length === 1) {
    return { dataset: tables[0].name, goal: message.slice(0, 500) };
  }
  // Trigger present but dataset ambiguous → let the regular agent loop handle it.
  return null;
}

/** Wrap a pipeline run as an AgentRunResult (steps = stages), with progress events. */
async function pipelineAsAgentRun(
  message: string,
  sessionId: string,
  request: PipelineRequest,
  opts: RunLoopOptions = {}
): Promise<AgentRunResult> {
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
      agentId: 'scientist',
      sessionId,
      message: message.slice(0, 2000),
      status: 'running',
    },
  });
  emit({ type: 'meta', agentId: 'scientist', runId: runRow.id });
  emit({
    type: 'stage',
    name: 'PIPELINE',
    status: 'started',
    detail: `Automated data science pipeline on ${request.dataset}`,
  });

  const pipeline = await runDataSciencePipeline(request.dataset, request.goal || message);
  const durationMs = Date.now() - started;

  await db.agentRun.update({
    where: { id: runRow.id },
    data: {
      answer: pipeline.report ?? 'Pipeline completed.',
      status: 'done',
      artifactsJson: JSON.stringify(pipeline.artifacts),
      durationMs,
    },
  });

  const steps: AgentRunStep[] = [];
  for (let i = 0; i < pipeline.stages.length; i++) {
    const stage = pipeline.stages[i];
    const input = JSON.stringify({ dataset: request.dataset, goal: request.goal });
    const output = stage.output.slice(0, 1500);
    const status = stage.status === 'error' ? 'error' : 'ok';
    const stepRow = await db.agentRunStep.create({
      data: {
        runId: runRow.id,
        idx: i,
        tool: `pipeline:${stage.name.toLowerCase()}`,
        input,
        output,
        durationMs: stage.durationMs,
        status,
      },
    });
    const step: AgentRunStep = {
      id: stepRow.id,
      index: i,
      tool: `pipeline:${stage.name.toLowerCase()}`,
      input,
      output,
      durationMs: stage.durationMs,
      status,
    };
    steps.push(step);
    emit({ type: 'tool', step });
  }
  emit({
    type: 'stage',
    name: 'PIPELINE',
    status: 'done',
    detail: `${pipeline.stages.length} stages in ${durationMs}ms`,
  });

  for (const artifact of pipeline.artifacts) {
    emit({ type: 'artifact', artifact });
  }
  const answer = pipeline.report ?? 'Pipeline completed - see artifacts.';
  if (opts.onEvent) {
    // Chunked report deltas (pipeline report is produced in one pass).
    const chunkSize = Math.max(80, Math.ceil(answer.length / 8));
    for (let i = 0; i < answer.length; i += chunkSize) {
      emit({ type: 'delta', text: answer.slice(i, i + chunkSize) });
    }
  }

  return {
    runId: runRow.id,
    agentId: 'scientist',
    answer,
    steps,
    artifacts: pipeline.artifacts,
    durationMs,
  };
}

export async function runScientist(
  message: string,
  sessionId = 'default',
  opts: RunLoopOptions = {}
): Promise<AgentRunResult> {
  try {
    const pipelineRequest = await detectPipelineRequest(message);
    if (pipelineRequest) {
      return await pipelineAsAgentRun(message, sessionId, pipelineRequest, opts);
    }
  } catch (err) {
    // Fall back to the standard loop if pipeline detection fails.
    console.error('[makos:scientist] pipeline dispatch failed:', err instanceof Error ? err.message : err);
  }
  return runAgentLoop(persona, message, sessionId, opts);
}

export const scientistId: AgentId = 'scientist';
