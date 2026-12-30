/**
 * MAKOS Agents layer - the end-to-end Data Science pipeline (NOVA autopilot).
 * PROFILING → CLEANING → EDA → MINING → EVALUATION → REPORT, fully automated:
 * every stage is executed with the kernel's own mining library, persisted to the
 * PipelineRun row as it completes, and closed by a single goal-aware LLM report.
 * Budget: at most 1 LLM call (the final report).
 */
import { db } from '@/lib/db';
import type { Artifact, PipelineRunDef, PipelineStage } from '@/types/makos';
import { chatComplete } from '../core/llm';
import { introspectTable, assertDatasetTable } from '../mercury/schema';
import {
  aprioriRules,
  correlationMatrix,
  decisionTreeCART,
  descriptiveStats,
  kmeansAnalysis,
  loadTable,
  miningArtifacts,
  numericColumns,
  pcaAnalysis,
  quantile,
  textColumns,
  type MiningResult,
  type Row,
} from './mining';

const CONTEXT_CAP = 7000;

function round(v: number, digits = 3): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Build a histogram artifact (binned counts) for one numeric column. */
function histogramArtifact(
  table: string,
  column: string,
  rows: Row[],
  bins = 12
): Artifact {
  const xs = rows.map((r) => r[column]).filter((v): v is number => typeof v === 'number');
  if (xs.length === 0) {
    return { type: 'metrics', title: `Distribution - ${column}`, items: [{ label: 'Values', value: 0 }] };
  }
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  const width = (max - min) / bins || 1;
  const counts = new Array<number>(bins).fill(0);
  for (const v of xs) {
    const idx = Math.min(bins - 1, Math.floor((v - min) / width));
    counts[idx]++;
  }
  const q1 = quantile(xs, 0.25);
  const q3 = quantile(xs, 0.75);
  return {
    type: 'chart',
    title: `Distribution - ${column} (${table})`,
    chartType: 'histogram',
    xKey: 'bin',
    series: [{ key: 'count', label: 'Count' }],
    data: counts.map((count, i) => ({
      bin: `${round(min + i * width)}–${round(min + (i + 1) * width)}`,
      count,
    })),
    // Enrichment for metrics synthesis happens via the returned artifact only.
  };
}

interface CleaningOutcome {
  table: string;
  cleanedTable: string | null;
  duplicatesRemoved: number;
  nullsImputed: number;
  coercions: number;
  plan: string;
  rows: number;
}

/** Stage 2 - CLEANING: duplicate removal, type coercion, median imputation. */
async function cleanDataset(dataset: string): Promise<CleaningOutcome> {
  const data = await loadTable(dataset);
  const meta = await introspectTable(assertDatasetTable(dataset));
  const idLike = new Set(
    data.columns.filter((c) => c === 'id' || /^.*_id$/.test(c) || /^id_/i.test(c))
  );
  const keyColumns = data.columns.filter((c) => !idLike.has(c));

  // 1) Exact duplicate rows (ignoring surrogate id-like columns).
  const seen = new Set<string>();
  const dedupedRows: Row[] = [];
  let duplicatesRemoved = 0;
  for (const row of data.rows) {
    const key = JSON.stringify(keyColumns.map((c) => row[c]));
    if (seen.has(key)) {
      duplicatesRemoved++;
      continue;
    }
    seen.add(key);
    dedupedRows.push(row);
  }

  // 2) Type coercion: text columns that are fully numeric-looking become numeric.
  const numericSet = new Set(numericColumns(data));
  const coercedColumns = new Set<string>();
  let coercions = 0;
  for (const col of data.columns) {
    if (numericSet.has(col)) continue;
    const nonNull = data.rows.map((r) => r[col]).filter((v) => v !== null);
    if (nonNull.length === 0) continue;
    const numericLooking = nonNull.every((v) => {
      const s = String(v).trim();
      return s !== '' && Number.isFinite(Number(s));
    });
    if (numericLooking) {
      coercedColumns.add(col);
      coercions += nonNull.length;
    }
  }

  // 3) Missing-value plan + median imputation for numeric columns with nulls.
  const nullPlan: string[] = [];
  let nullsImputed = 0;
  const impute: Record<string, number | string> = {};
  for (const col of data.columns) {
    const nullCount = data.rows.filter((r) => r[col] === null).length;
    if (nullCount === 0) continue;
    if (numericSet.has(col) || coercedColumns.has(col)) {
      const xs = data.rows
        .map((r) => r[col])
        .filter((v): v is number => typeof v === 'number');
      const med = xs.length > 0 ? quantile(xs, 0.5) : 0;
      impute[col] = round(med, 4);
      nullsImputed += nullCount;
      nullPlan.push(`${col}: ${nullCount} nulls → imputed median ${round(med, 4)}`);
    } else {
      const values = data.rows.map((r) => r[col]).filter((v) => v !== null);
      const counts = new Map<string, number>();
      for (const v of values) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
      const mode = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown';
      impute[col] = mode;
      nullsImputed += nullCount;
      nullPlan.push(`${col}: ${nullCount} nulls → filled mode "${mode}"`);
    }
  }

  const anyCleaning = duplicatesRemoved > 0 || nullsImputed > 0 || coercions > 0;
  let cleanedTable: string | null = null;

  if (anyCleaning) {
    // Materialize the cleaned view as ds_clean_<slug>.
    const slug = dataset.replace(/^ds_/, '').replace(/[^a-z0-9_]/g, '').slice(0, 40);
    cleanedTable = `ds_clean_${slug}`.slice(0, 60);
    assertDatasetTable(cleanedTable);
    const q = (ident: string) => `"${ident.replace(/"/g, '')}"`;
    const colDefs = meta.columns
      .map((c) => {
        const type = coercedColumns.has(c.name)
          ? 'REAL'
          : numericSet.has(c.name)
            ? c.type || 'REAL'
            : c.type || 'TEXT';
        return `${q(c.name)} ${type}`;
      })
      .join(', ');
    const cleanedRows = dedupedRows.map((row) => {
      const out: Row = { ...row };
      for (const [col, value] of Object.entries(impute)) {
        if (out[col] === null) out[col] = value;
      }
      for (const col of coercedColumns) {
        const v = out[col];
        if (typeof v === 'string') out[col] = Number(v);
      }
      return out;
    });
    await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${q(cleanedTable)}`);
    await db.$executeRawUnsafe(`CREATE TABLE ${q(cleanedTable)} (${colDefs})`);
    const allCols = meta.columns.map((c) => c.name);
    const batchSize = Math.max(1, Math.floor(900 / allCols.length));
    const colList = allCols.map(q).join(', ');
    for (let start = 0; start < cleanedRows.length; start += batchSize) {
      const batch = cleanedRows.slice(start, start + batchSize);
      const placeholders = batch.map(() => `(${allCols.map(() => '?').join(', ')})`).join(', ');
      const params: (string | number | null)[] = [];
      for (const row of batch) params.push(...allCols.map((c) => row[c] ?? null));
      await db.$executeRawUnsafe(
        `INSERT INTO ${q(cleanedTable)} (${colList}) VALUES ${placeholders}`,
        ...params
      );
    }
  }

  const plan =
    `Duplicates removed: ${duplicatesRemoved}. ` +
    (coercions > 0
      ? `Type coercions: ${coercedColumns.size} column(s) converted to numeric (${[...coercedColumns].join(', ')}). `
      : 'Type coercions: none needed. ') +
    (nullPlan.length > 0 ? `Missing values: ${nullPlan.join('; ')}.` : 'Missing values: none found.');

  return {
    table: dataset,
    cleanedTable,
    duplicatesRemoved,
    nullsImputed,
    coercions,
    plan,
    rows: anyCleaning ? dedupedRows.length : data.rows.length,
  };
}

/** Auto-select the mining algorithm from the data shape. */
async function autoMine(
  table: string
): Promise<{ result: MiningResult; choice: string; reason: string }> {
  const data = await loadTable(table);
  const numeric = numericColumns(data).filter(
    (c) => c !== 'id' && !/_id$/.test(c) && !/^id_/i.test(c)
  );
  const cats = textColumns(data, 2, 8);

  // Prefer a supervised target when a low-cardinality categorical column exists.
  if (cats.length > 0 && numeric.length >= 2) {
    const preferred =
      cats.find((c) => /segment|categor|class|type|channel|region|label|group|status/i.test(c)) ??
      cats.reduce((best, c) => {
        const dist = (col: string) =>
          new Set(data.rows.map((r) => r[col]).filter((v) => v !== null).map(String)).size;
        return dist(c) < dist(best) ? c : best;
      }, cats[0]);
    const targetDistinct = new Set(
      data.rows.map((r) => r[preferred]).filter((v) => v !== null).map(String)
    ).size;
    const reason =
      `categorical target "${preferred}" (${targetDistinct} classes) + ${numeric.length} numeric features → supervised CART decision tree`;
    try {
      const result = await decisionTreeCART(table, {
        target: preferred,
        features: numeric.slice(0, 6),
        maxDepth: 4,
        minSamplesLeaf: 5,
      });
      return { result, choice: 'decision_tree', reason };
    } catch {
      // fall through to unsupervised mining
    }
  }

  if (numeric.length >= 2) {
    const n = data.rows.length;
    const k = Math.max(2, Math.min(6, Math.round(Math.sqrt(n / 8))));
    const reason = `${numeric.length} numeric columns and no clear target → k-means (k=${k}) on ${numeric.slice(0, 3).join(', ')}`;
    const result = await kmeansAnalysis(table, {
      columns: numeric.slice(0, 3),
      k,
    });
    return { result, choice: 'kmeans', reason };
  }

  if (cats.length >= 2) {
    const reason = `no numeric pairs but ${cats.length} low-cardinality categorical columns → Apriori association rules`;
    const result = await aprioriRules(table, { minSupport: 0.08, minConfidence: 0.4 });
    return { result, choice: 'apriori', reason };
  }

  if (numeric.length === 1) {
    const reason = 'only one numeric column → PCA on the numeric column set';
    const result = await pcaAnalysis(table, { components: 2 });
    return { result, choice: 'pca', reason };
  }

  throw new Error('Dataset has neither numeric columns nor categorical pairs to mine.');
}

/** Algorithm-specific evaluation metrics. */
function evaluateMining(choice: string, result: MiningResult): { output: string; metrics: Artifact } {
  const data = (result.data ?? {}) as Record<string, unknown>;
  const num = (key: string): number => {
    const v = data[key];
    return typeof v === 'number' ? v : NaN;
  };
  if (choice === 'kmeans') {
    const cut = (data.cut ?? {}) as { silhouette?: number };
    const silhouette = Number.isFinite(num('silhouette')) ? num('silhouette') : Number(cut.silhouette ?? 0);
    const inertia = num('inertia');
    return {
      output:
        `Clustering quality: silhouette=${round(silhouette, 4)} ` +
        `(${silhouette > 0.5 ? 'strong structure' : silhouette > 0.25 ? 'reasonable structure' : 'weak structure'}), ` +
        `inertia=${round(inertia, 2)} (within-cluster sum of squares).`,
      metrics: {
        type: 'metrics',
        title: 'Evaluation - clustering',
        items: [
          { label: 'Silhouette', value: round(silhouette, 4), hint: 'higher is tighter, well-separated' },
          { label: 'Inertia', value: round(inertia, 2), hint: 'within-cluster Σd²' },
        ],
      },
    };
  }
  if (choice === 'decision_tree') {
    const test = (data.test ?? {}) as Record<string, number>;
    const trainAccuracy = num('trainAccuracy');
    const gap = trainAccuracy - (test.accuracy ?? 0);
    return {
      output:
        `Classification quality: holdout accuracy=${round(test.accuracy ?? 0, 4)}, macro F1=${round(test.f1 ?? 0, 4)}, ` +
        `train accuracy=${round(trainAccuracy, 4)} (overfit gap ${round(gap, 4)} - ` +
        `${gap > 0.25 ? 'consider a shallower tree' : 'acceptable'}).`,
      metrics: {
        type: 'metrics',
        title: 'Evaluation - classifier',
        items: [
          { label: 'Test accuracy', value: round(test.accuracy ?? 0, 4) },
          { label: 'Macro F1', value: round(test.f1 ?? 0, 4) },
          { label: 'Macro precision', value: round(test.precision ?? 0, 4) },
          { label: 'Macro recall', value: round(test.recall ?? 0, 4) },
          { label: 'Train accuracy', value: round(trainAccuracy, 4) },
          { label: 'Overfit gap', value: round(gap, 4) },
        ],
      },
    };
  }
  if (choice === 'pca') {
    const explained = (data.explained ?? []) as number[];
    const cumulative2 = (explained[0] ?? 0) + (explained[1] ?? 0);
    return {
      output:
        `Dimensionality quality: PC1 explains ${round((explained[0] ?? 0) * 100, 2)}%, ` +
        `PC1+PC2 explain ${round(cumulative2 * 100, 2)}% of total variance.`,
      metrics: {
        type: 'metrics',
        title: 'Evaluation - PCA',
        items: [
          { label: 'PC1 variance', value: `${round((explained[0] ?? 0) * 100, 2)}%` },
          { label: 'PC1+PC2 variance', value: `${round(cumulative2 * 100, 2)}%` },
          { label: 'Kaiser components', value: Number(data.kaiser ?? 0) },
        ],
      },
    };
  }
  // apriori
  const rules = (data.rules ?? []) as { lift: number }[];
  const bestLift = rules.reduce((acc, r) => Math.max(acc, r.lift), 0);
  return {
    output:
      `Association quality: ${rules.length} rules mined, best lift=${round(bestLift, 3)} ` +
      `(${bestLift > 1.5 ? 'meaningful co-occurrence structure' : 'weak co-occurrence structure'}).`,
    metrics: {
      type: 'metrics',
      title: 'Evaluation - association rules',
      items: [
        { label: 'Rules', value: rules.length },
        { label: 'Best lift', value: round(bestLift, 3) },
      ],
    },
  };
}

/**
 * Run the full automated Data Science pipeline on one dataset.
 * LLM budget: exactly one call (the final report).
 */
export async function runDataSciencePipeline(
  dataset: string,
  goal: string
): Promise<PipelineRunDef> {
  const started = Date.now();
  const table = assertDatasetTable(dataset);
  const runRow = await db.pipelineRun.create({
    data: {
      goal: goal.slice(0, 500),
      dataset: table,
      status: 'running',
      stagesJson: '[]',
      artifactsJson: '[]',
    },
  });

  const stages: PipelineStage[] = [];
  const artifacts: Artifact[] = [];
  const stageOutputs: string[] = [];

  const persistStages = async (status: string): Promise<void> => {
    await db.pipelineRun.update({
      where: { id: runRow.id },
      data: { stagesJson: JSON.stringify(stages), status },
    });
  };

  const runStage = async (
    name: string,
    fn: () => Promise<{ output: string; stageArtifacts?: Artifact[] }>
  ): Promise<{ output: string } | null> => {
    const t0 = Date.now();
    try {
      const { output, stageArtifacts } = await fn();
      stages.push({ name, status: 'done', output, durationMs: Date.now() - t0 });
      if (stageArtifacts) artifacts.push(...stageArtifacts);
      stageOutputs.push(`### ${name}\n${output}`);
      await persistStages('running');
      return { output };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      stages.push({
        name,
        status: 'error',
        output: `Error: ${message}`,
        durationMs: Date.now() - t0,
      });
      stageOutputs.push(`### ${name}\nError: ${message}`);
      await persistStages('running');
      return null;
    }
  };

  /* ------------------------------ 1. PROFILING ------------------------------ */
  await runStage('PROFILING', async () => {
    const stats = await descriptiveStats(table);
    const data = await loadTable(table);
    const numericSet = new Set(numericColumns(data));
    const profileRows: Row[] = data.columns.map((col) => {
      const values = data.rows.map((r) => r[col]);
      const nonNull = values.filter((v) => v !== null);
      const nullCount = values.length - nonNull.length;
      const distinct = new Set(nonNull.map(String)).size;
      const row: Row = {
        column: col,
        kind: numericSet.has(col) ? 'numeric' : 'categorical',
        nulls: nullCount,
        null_share: round((nullCount / Math.max(1, values.length)) * 100, 1),
        distinct,
      };
      if (numericSet.has(col)) {
        const xs = nonNull as number[];
        row.min = round(Math.min(...xs), 3);
        row.max = round(Math.max(...xs), 3);
      } else if (nonNull.length > 0) {
        const counts = new Map<string, number>();
        for (const v of nonNull) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
        row.top_value = `${top[0]} (${round((top[1] / nonNull.length) * 100, 1)}%)`;
      }
      return row;
    });
    const profileArtifact: Artifact = {
      type: 'table',
      title: `Column profile - ${table}`,
      columns: Object.keys(profileRows[0] ?? { column: '' }),
      rows: profileRows,
      rowCount: profileRows.length,
    };
    const statsArtifacts = miningArtifacts(stats, `Descriptive statistics - ${table}`);
    return {
      output:
        `${table}: ${data.rows.length} rows × ${data.columns.length} columns ` +
        `(${numericSet.size} numeric, ${data.columns.length - numericSet.size} categorical). ` +
        `Null cells: ${profileRows.reduce((acc, r) => acc + Number(r.nulls ?? 0), 0)}. ` +
        `High-cardinality columns (>12 distinct): ${
          profileRows.filter((r) => Number(r.distinct ?? 0) > 12).map((r) => r.column).join(', ') || 'none'
        }. ` +
        `Key stats - ${stats.summary}`,
      stageArtifacts: [profileArtifact, ...statsArtifacts.slice(0, 2)],
    };
  });

  /* ------------------------------ 2. CLEANING ------------------------------ */
  let workingTable = table;
  await runStage('CLEANING', async () => {
    const outcome = await cleanDataset(table);
    if (outcome.cleanedTable) workingTable = outcome.cleanedTable;
    const artifact: Artifact = {
      type: 'metrics',
      title: `Cleaning - ${table}`,
      items: [
        { label: 'Duplicate rows removed', value: outcome.duplicatesRemoved },
        { label: 'Type coercions applied', value: outcome.coercions },
        { label: 'Missing values handled', value: outcome.nullsImputed },
        { label: 'Working table', value: outcome.cleanedTable ?? table, hint: outcome.cleanedTable ? 'materialized cleaned view' : 'original (already clean)' },
        { label: 'Rows after cleaning', value: outcome.rows },
      ],
    };
    const output = outcome.cleanedTable
      ? `Cleaning materialized ${outcome.cleanedTable} (${outcome.rows} rows). ${outcome.plan}`
      : `No cleaning was required - the dataset is already complete and well-typed. ${outcome.plan}`;
    return { output, stageArtifacts: [artifact] };
  });

  /* ------------------------------ 3. EDA ------------------------------ */
  await runStage('EDA', async () => {
    const corr = await correlationMatrix(workingTable);
    const corrArtifacts = miningArtifacts(corr, `Correlation analysis - ${workingTable}`);
    const data = await loadTable(workingTable);
    const numeric = numericColumns(data).filter(
      (c) => c !== 'id' && !/_id$/.test(c)
    );
    const histogramCols = numeric.slice(0, 2);
    const hists = histogramCols.map((c) => histogramArtifact(workingTable, c, data.rows));
    const topPairs = (corr.rows ?? []).slice(0, 5).map((r) => `${r.variable_a} vs ${r.variable_b}: r=${r.pearson} (p=${r.p_value})`);
    return {
      output:
        `Correlation structure (n=${(corr.data as { n?: number })?.n ?? ' - '}): ${topPairs.join('; ')}. ` +
        `Distributions inspected for ${histogramCols.join(', ') || '(no numeric columns)'}.`,
      stageArtifacts: [...corrArtifacts, ...hists],
    };
  });

  /* ------------------------------ 4. MINING ------------------------------ */
  let minedChoice = '';
  let minedResult: MiningResult | null = null;
  await runStage('MINING', async () => {
    const { result, choice, reason } = await autoMine(workingTable);
    minedChoice = choice;
    minedResult = result;
    const miningStageArtifacts = miningArtifacts(result, `${result.model?.algorithm ?? choice} - ${workingTable}`);
    return {
      output: `Auto-selected ${choice} because ${reason}. ${result.summary}`,
      stageArtifacts: miningStageArtifacts,
    };
  });
  const miningStageRow = stages.find((s) => s.name === 'MINING');

  /* ------------------------------ 5. EVALUATION ------------------------------ */
  await runStage('EVALUATION', async () => {
    if (!minedResult) {
      // The mining stage failed - evaluate the EDA evidence instead.
      const corr = stages.find((s) => s.name === 'EDA');
      return {
        output: `Mining evaluation skipped (mining stage ${miningStageRow?.status ?? 'unknown'}). ${corr?.output ?? ''}`,
        stageArtifacts: [],
      };
    }
    const evaluation = evaluateMining(minedChoice, minedResult);
    return {
      output: evaluation.output,
      stageArtifacts: [evaluation.metrics],
    };
  });

  /* ------------------------------ 6. REPORT ------------------------------ */
  let report = '';
  await runStage('REPORT', async () => {
    const miningFailed = miningStageRow?.status === 'error';
    const context = stageOutputs
      .filter((s) => !s.startsWith('### REPORT'))
      .join('\n\n')
      .slice(0, CONTEXT_CAP);
    report = await chatComplete(
      [
        {
          role: 'system',
          content:
            'You are NOVA, the AI Scientist of the MAKOS platform. You just executed an automated ' +
            'data science pipeline (profiling, cleaning, exploratory analysis, mining, evaluation) ' +
            'over a live dataset. Write a scientific report in plain language for a business audience: ' +
            'what was done, what the numbers say, what to do next. Use the concrete statistics from the ' +
            'stage outputs verbatim (correlations with p-values, cluster silhouettes, accuracies, F1, ' +
            'explained variance, rules with lift). Structure with short section headings on their own ' +
            'lines. 200-350 words. No markdown tables, no emojis.',
        },
        {
          role: 'user',
          content:
            `Dataset: ${table} (analysis ran on ${workingTable}).\n` +
            `Goal: ${goal || 'general understanding of the dataset'}\n` +
            `${miningFailed ? 'Note: the mining stage reported an error - acknowledge it and lean on the EDA findings.\n' : ''}` +
            `Stage outputs:\n${context}`,
        },
      ],
      {
        fallback:
          'The pipeline completed all kernel stages, but the report channel glitched. The stage outputs and artifacts carry the full findings.',
      }
    );
    return { output: truncate(report, 1200) };
  });

  const durationMs = Date.now() - started;
  const hasError = stages.some((s) => s.status === 'error');
  const finalStatus = hasError ? 'error' : 'done';

  const result: PipelineRunDef = {
    id: runRow.id,
    goal,
    dataset: table,
    status: finalStatus,
    stages,
    artifacts,
    report,
    durationMs,
    createdAt: runRow.createdAt.toISOString(),
  };

  await db.pipelineRun.update({
    where: { id: runRow.id },
    data: {
      status: finalStatus,
      stagesJson: JSON.stringify(stages),
      artifactsJson: JSON.stringify(artifacts),
      report,
      durationMs,
    },
  });

  return result;
}

/** List recent pipeline runs (contract view). */
export async function listPipelineRuns(limit = 20): Promise<PipelineRunDef[]> {
  const rows = await db.pipelineRun.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return rows.map((run) => ({
    id: run.id,
    goal: run.goal,
    dataset: run.dataset,
    status: run.status === 'error' ? 'error' : run.status === 'done' ? 'done' : 'running',
    stages: JSON.parse(run.stagesJson || '[]') as PipelineStage[],
    artifacts: JSON.parse(run.artifactsJson || '[]') as Artifact[],
    report: run.report ?? undefined,
    durationMs: run.durationMs ?? undefined,
    createdAt: run.createdAt.toISOString(),
  }));
}
