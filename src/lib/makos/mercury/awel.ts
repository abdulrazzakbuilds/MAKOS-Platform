// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mercury/awel.ts — AWEL (Agentic Workflow Expression Language) engine.
// Port of the data-plane's `core/awel` DAG execution model:
//   • DAG with Kahn topological ordering
//   • Operator kinds: input / llm / sql / transform / branch / join / rag /
//     output / webhook — each with parametric execution
//   • Context passing via {{nodeId}} template references between operators
//   • Branch operators route flow along labelled edges
//   • Join operators synchronize parallel lanes
//   • Per-node retry with exponential backoff + skip propagation on failure
// ═══════════════════════════════════════════════════════════════════════════

import type { AwelGraph, AwelNode, AwelRunState, AwelNodeState, NodeStatus } from '../core/types';
import { getMakosConfig } from '../core/config';

// ── Graph analysis ──────────────────────────────────────────────────────────

export class CyclicGraphError extends Error {
  constructor() {
    super('AWEL graph contains a cycle — DAG invariant violated.');
    this.name = 'CyclicGraphError';
  }
}

/** Kahn topological order; throws on cycles. */
export function topoSort(graph: AwelGraph): string[] {
  const indegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const node of graph.nodes) {
    indegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (!indegree.has(edge.from) || !indegree.has(edge.to)) {
      throw new Error(`Edge references unknown node: ${edge.from} → ${edge.to}`);
    }
    adjacency.get(edge.from)!.push(edge.to);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const queue = graph.nodes
    .filter((n) => (indegree.get(n.id) ?? 0) === 0)
    .map((n) => n.id);
  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const next of adjacency.get(id) ?? []) {
      const d = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, d);
      if (d === 0) queue.push(next);
    }
  }
  if (order.length !== graph.nodes.length) throw new CyclicGraphError();
  return order;
}

/** Validate a graph for structural sanity (used by API on save). */
export function validateGraph(graph: AwelGraph): { ok: boolean; error?: string } {
  const ids = new Set(graph.nodes.map((n) => n.id));
  if (ids.size !== graph.nodes.length) return { ok: false, error: 'Duplicate node ids.' };
  try {
    topoSort(graph);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  // Branch nodes need at least 2 labelled outgoing edges
  for (const node of graph.nodes) {
    if (node.kind === 'branch') {
      const outs = graph.edges.filter((e) => e.from === node.id);
      if (outs.length < 2 || outs.some((e) => !e.label)) {
        return { ok: false, error: 'Branch operators require ≥2 labelled outgoing edges.' };
      }
    }
  }
  return { ok: true };
}

// ── Execution context ───────────────────────────────────────────────────────

class ExecutionContext {
  outputs = new Map<string, unknown>();
  skipped = new Set<string>();

  /** Resolve {{nodeId}} / {{nodeId.field}} template references in params. */
  resolve(value: unknown): unknown {
    if (typeof value === 'string') {
      const ref = value.match(/^\{\{\s*([a-zA-Z0-9_]+)(?:\.([a-zA-Z0-9_.]+))?\s*\}\}$/);
      if (ref) {
        const out = this.outputs.get(ref[1]);
        if (ref[2] && out !== null && typeof out === 'object') {
          return (out as Record<string, unknown>)[ref[2]] ?? null;
        }
        return out ?? null;
      }
      // Inline interpolation for embedded references
      return value.replace(
        /\{\{\s*([a-zA-Z0-9_]+)(?:\.([a-zA-Z0-9_.]+))?\s*\}\}/g,
        (_, nodeId, field) => {
          let out: unknown = this.outputs.get(nodeId);
          if (field && out && typeof out === 'object') {
            out = (out as Record<string, unknown>)[field];
          }
          return out === null || out === undefined ? '' : String(out);
        }
      );
    }
    if (Array.isArray(value)) return value.map((v) => this.resolve(v));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[k] = this.resolve(v);
      return out;
    }
    return value;
  }
}

// ── Operator implementations ────────────────────────────────────────────────

export interface AwelDependencies {
  /** LLM completion — provided by the Core LLM proxy */
  llm: (prompt: string, system?: string) => Promise<string>;
  /** SQL execution — provided by MercuryEngine */
  sql: (sourceId: string, sql: string) => Promise<{ columns: string[]; rows: Record<string, unknown>[]; rowCount: number }>;
  /** RAG retrieval — provided by VenusEngine */
  rag: (query: string, topK?: number) => Promise<{ context: string; hits: Array<{ documentTitle: string; snippet: string }> }>;
  /** Webhook dispatch — provided by the mesh */
  webhook: (url: string, payload: unknown) => Promise<{ status: number }>;
  /** Real AI employee dispatch — the workforce lane */
  agent: (goal: string, employee?: string, totalSteps?: number) => Promise<{ summary: string; status: string }>;
  /** Governed HUMAIN tool dispatch */
  tool: (toolId: string, args: Record<string, unknown>) => Promise<{ summary: string; ok: boolean }>;
}

async function executeNode(
  node: AwelNode,
  ctx: ExecutionContext,
  deps: AwelDependencies,
  incoming: string[]
): Promise<{ output: unknown; branchLabel?: string }> {
  const p = node.params ?? {};
  switch (node.kind) {
    case 'input': {
      const value = ctx.resolve(p.value ?? p.text ?? '');
      return { output: { kind: 'input', value } };
    }
    case 'llm': {
      const prompt = String(ctx.resolve(p.prompt ?? '') ?? '');
      const system = typeof p.system === 'string' ? (ctx.resolve(p.system) as string) : undefined;
      const content = await deps.llm(prompt, system);
      return { output: { kind: 'llm', prompt, content } };
    }
    case 'sql': {
      const sourceId = String(ctx.resolve(p.sourceId ?? '') ?? '');
      const sql = String(ctx.resolve(p.sql ?? '') ?? '');
      const result = await deps.sql(sourceId, sql);
      return { output: { kind: 'sql', sql, ...result } };
    }
    case 'rag': {
      const query = String(ctx.resolve(p.query ?? '') ?? '');
      const retrieval = await deps.rag(query, typeof p.topK === 'number' ? p.topK : undefined);
      return { output: { kind: 'rag', query, ...retrieval } };
    }
    case 'transform': {
      const input = incoming.length > 0 ? ctx.outputs.get(incoming[0]) : null;
      const expression = String(p.expression ?? 'identity');
      const output = applyTransform(expression, input, p);
      return { output: { kind: 'transform', expression, value: output } };
    }
    case 'branch': {
      const input = incoming.length > 0 ? ctx.outputs.get(incoming[0]) : null;
      const label = evaluateBranch(String(p.condition ?? 'else'), input, ctx);
      return { output: { kind: 'branch', taken: label }, branchLabel: label };
    }
    case 'join': {
      // Merge all incoming outputs keyed by their node labels
      const merged: Record<string, unknown> = {};
      for (const from of incoming) {
        const node = ctx.outputs.get(from);
        merged[from] = node;
      }
      return { output: { kind: 'join', merged } };
    }
    case 'output': {
      const input = incoming.length > 0 ? ctx.outputs.get(incoming[0]) : null;
      return { output: { kind: 'output', value: input } };
    }
    case 'webhook': {
      const url = String(ctx.resolve(p.url ?? '') ?? '');
      const status = await deps.webhook(url, ctx.resolve(p.payload ?? {}));
      return { output: { kind: 'webhook', url, status } };
    }
    case 'agent': {
      // A real AI HQ employee runs this node — plans, uses tools, reports.
      const goal = String(ctx.resolve(p.goal ?? p.prompt ?? '') ?? '');
      if (!goal) throw new Error('agent operator needs a goal');
      const employee = typeof p.employee === 'string' && p.employee ? (ctx.resolve(p.employee) as string) : undefined;
      const totalSteps = typeof p.totalSteps === 'number' ? p.totalSteps : undefined;
      const res = await deps.agent(goal, employee, totalSteps);
      return { output: { kind: 'agent', goal, employee: employee ?? '(auto)', status: res.status, content: res.summary } };
    }
    case 'tool': {
      // Any governed HUMAIN tool runs this node (sql_query, web_search, report_write…)
      const toolId = String(ctx.resolve(p.tool ?? '') ?? '');
      if (!toolId) throw new Error('tool operator needs a tool id');
      let toolArgs = ctx.resolve(p.args ?? {}) as Record<string, unknown>;
      if (typeof toolArgs === 'string') {
        // The inspector stores raw JSON strings while the operator types —
        // parse them at dispatch; unparsable means empty args (tool defaults).
        try {
          toolArgs = JSON.parse(toolArgs) as Record<string, unknown>;
        } catch {
          toolArgs = {};
        }
      }
      if (!toolArgs || typeof toolArgs !== 'object') toolArgs = {};
      const res = await deps.tool(toolId, toolArgs);
      return { output: { kind: 'tool', tool: toolId, ok: res.ok, content: res.summary } };
    }
    default:
      throw new Error(`Unknown AWEL operator kind: ${(node as AwelNode).kind}`);
  }
}

function applyTransform(expression: string, input: unknown, params: Record<string, unknown>): unknown {
  switch (expression) {
    case 'identity':
      return input;
    case 'extract': {
      // extract: { field: "content" } pulls a field from upstream output
      const field = String(params.field ?? 'value');
      if (input && typeof input === 'object') {
        return (input as Record<string, unknown>)[field] ?? null;
      }
      return null;
    }
    case 'json': {
      if (typeof input === 'string') {
        try {
          return JSON.parse(input);
        } catch {
          return null;
        }
      }
      return input;
    }
    case 'template': {
      // template: { text: "Summary: {{n1.content}}" } — resolved by ctx
      return params.text ?? '';
    }
    case 'csv': {
      if (Array.isArray(input)) return input;
      return input;
    }
    default:
      return input;
  }
}

function evaluateBranch(condition: string, input: unknown, ctx: ExecutionContext): string {
  // Supported: "else", "nonempty", "contains:TERM", "rowcount>N"
  if (condition === 'else') return 'else';
  if (condition === 'nonempty') {
    const v = input && typeof input === 'object' ? (input as Record<string, unknown>).value ?? input : input;
    return v !== null && v !== undefined && v !== '' ? 'true' : 'false';
  }
  if (condition.startsWith('contains:')) {
    const term = condition.slice('contains:'.length).toLowerCase();
    const text = JSON.stringify(input ?? '').toLowerCase();
    return text.includes(term) ? 'true' : 'false';
  }
  if (condition.startsWith('rowcount>')) {
    const n = Number(condition.slice('rowcount>'.length));
    const rows = input && typeof input === 'object' ? ((input as Record<string, unknown>).rows as unknown[]) : null;
    return Array.isArray(rows) && rows.length > n ? 'true' : 'false';
  }
  return 'else';
}

// ── The runner ──────────────────────────────────────────────────────────────

export interface RunHooks {
  onNodeState?: (nodeId: string, state: AwelNodeState) => void;
  onLog?: (entry: { nodeId: string; label: string; status: NodeStatus; message: string }) => void;
}

/**
 * Execute an AWEL DAG. Nodes run in topological order; branch nodes select
 * labelled edges (unselected lanes are skipped downstream unless joined by
 * other lanes). Each node retries up to `maxRetries` with backoff.
 */
export async function runDag(
  graph: AwelGraph,
  runId: string,
  workflowId: string,
  deps: AwelDependencies,
  hooks: RunHooks = {}
): Promise<AwelRunState> {
  const cfg = getMakosConfig().reliability;
  const order = topoSort(graph);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    incoming.get(edge.to)!.push(edge.from);
  }

  const ctx = new ExecutionContext();
  const state: AwelRunState = {
    runId,
    workflowId,
    status: 'running',
    nodes: Object.fromEntries(
      graph.nodes.map((n) => [
        n.id,
        { nodeId: n.id, status: 'idle' as NodeStatus, attempts: 0 },
      ])
    ),
    context: {},
    stepsLog: [],
    startedAt: new Date().toISOString(),
  };

  const setNodeState = (nodeId: string, patch: Partial<AwelNodeState>) => {
    const current = state.nodes[nodeId];
    state.nodes[nodeId] = { ...current, ...patch };
    hooks.onNodeState?.(nodeId, state.nodes[nodeId]);
  };

  const log = (nodeId: string, status: NodeStatus, message: string) => {
    const entry = {
      nodeId,
      label: nodeById.get(nodeId)?.label ?? nodeId,
      status,
      message,
      at: new Date().toISOString(),
    };
    state.stepsLog.push(entry);
    if (state.stepsLog.length > 200) state.stepsLog.shift();
    hooks.onLog?.(entry);
  };

  // Branch decisions: nodeId → chosen edge label
  const branchDecisions = new Map<string, string>();

  for (const nodeId of order) {
    const node = nodeById.get(nodeId)!;
    const incomers = incoming.get(nodeId) ?? [];

    // Skip when every incoming lane was skipped OR an unselected branch edge
    const skippedByBranch = incomers.some((from) => {
      const decision = branchDecisions.get(from);
      if (decision === undefined) return false;
      const edge = graph.edges.find((e) => e.from === from && e.to === nodeId);
      return edge !== undefined && edge.label !== undefined && edge.label !== decision;
    });
    const allSkipped = incomers.length > 0 && incomers.every((f) => ctx.skipped.has(f));
    if (skippedByBranch || allSkipped) {
      ctx.skipped.add(nodeId);
      setNodeState(nodeId, { status: 'skipped', finishedAt: new Date().toISOString() });
      log(nodeId, 'skipped', 'Skipped (branch not taken or upstream skipped).');
      continue;
    }

    setNodeState(nodeId, { status: 'running', startedAt: new Date().toISOString() });
    log(nodeId, 'running', `Executing ${node.kind} operator…`);

    let lastError: unknown = null;
    let executed = false;
    for (let attempt = 1; attempt <= cfg.maxRetries && !executed; attempt++) {
      try {
        const t0 = Date.now();
        const { output, branchLabel } = await executeNode(node, ctx, deps, incomers);
        ctx.outputs.set(nodeId, output);
        if (branchLabel !== undefined) branchDecisions.set(nodeId, branchLabel);
        setNodeState(nodeId, {
          status: 'succeeded',
          finishedAt: new Date().toISOString(),
          attempts: attempt,
          output: summarize(output),
        });
        log(nodeId, 'succeeded', `Completed in ${Date.now() - t0}ms${branchLabel ? ` → branch "${branchLabel}"` : ''}.`);
        executed = true;
      } catch (err) {
        lastError = err;
        setNodeState(nodeId, { attempts: attempt });
        log(
          nodeId,
          'failed',
          `Attempt ${attempt} failed: ${err instanceof Error ? err.message : String(err)}`
        );
        if (attempt < cfg.maxRetries) {
          await new Promise((r) => setTimeout(r, cfg.retryBackoffMs * 2 ** (attempt - 1)));
        }
      }
    }
    if (!executed) {
      setNodeState(nodeId, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        error: lastError instanceof Error ? lastError.message : String(lastError),
      });
      state.status = 'failed';
      state.error = `Node "${node.label}" failed: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`;
      state.finishedAt = new Date().toISOString();
      return state;
    }
  }

  state.status = 'succeeded';
  state.finishedAt = new Date().toISOString();
  // Final context = outputs of output nodes (or all terminal nodes)
  const terminals = graph.nodes.filter(
    (n) => !graph.edges.some((e) => e.from === n.id)
  );
  for (const t of terminals) {
    state.context[t.id] = summarize(ctx.outputs.get(t.id));
  }
  return state;
}

function summarize(output: unknown): unknown {
  const json = JSON.stringify(output);
  if (json === undefined) return null;
  if (json.length > 4000) {
    return { truncated: true, preview: json.slice(0, 4000) };
  }
  try {
    return JSON.parse(json);
  } catch {
    return { preview: json.slice(0, 4000) };
  }
}
