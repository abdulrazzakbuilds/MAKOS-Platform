/**
 * Plan DAG compiler - turns an approved Task Contract into a typed plan.
 *
 * A plan is NOT an arbitrary agent checklist: each node declares its key,
 * assigned capability (from the registry), dependencies, input, risk tier and
 * verification rule. The planner LLM only proposes; validation is
 * deterministic (unknown capabilities, cycles, missing deps and risk ceiling
 * violations are rejected before approval is possible).
 */
import { chatJSON } from '@/lib/makos/core/llm';
import type { TaskContract } from './contracts';
import { CAPABILITIES, capabilityById, renderCapabilityCatalog } from './capabilities';

export interface PlanNode {
  key: string;
  capabilityId: string;
  title: string;
  description: string;
  dependsOn: string[];
  input: Record<string, unknown>;
  riskTier: 'R0' | 'R1' | 'R2';
  verification: string;
}

export interface CompiledPlan {
  nodes: PlanNode[];
  planHash: string;
  version: string;
}

export class PlanValidationError extends Error {}

/** Deterministic validation of a proposed plan (post-LLM gate). */
export function validatePlan(nodes: PlanNode[], contract: TaskContract): void {
  if (nodes.length === 0) throw new PlanValidationError('plan has no nodes');
  if (nodes.length > contract.budget.maxNodes)
    throw new PlanValidationError(`plan exceeds node budget (${nodes.length} > ${contract.budget.maxNodes})`);
  const keys = new Set(nodes.map((n) => n.key));
  if (keys.size !== nodes.length) throw new PlanValidationError('duplicate node keys');

  for (const n of nodes) {
    if (!capabilityById(n.capabilityId))
      throw new PlanValidationError(`node ${n.key}: unknown capability ${n.capabilityId}`);
    for (const dep of n.dependsOn) {
      if (!keys.has(dep)) throw new PlanValidationError(`node ${n.key}: unknown dependency ${dep}`);
    }
    // Risk ceiling: a node may not exceed the contract's tier.
    const order = { R0: 0, R1: 1, R2: 2 } as const;
    if (order[n.riskTier] > order[contract.riskTier])
      throw new PlanValidationError(`node ${n.key}: risk ${n.riskTier} exceeds contract ceiling ${contract.riskTier}`);
  }

  // Cycle detection (iterative DFS).
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (key: string) => {
    const s = state.get(key) ?? 0;
    if (s === 1) throw new PlanValidationError(`plan contains a cycle at ${key}`);
    if (s === 2) return;
    state.set(key, 1);
    const node = nodes.find((n) => n.key === key)!;
    for (const dep of node.dependsOn) visit(dep);
    state.set(key, 2);
  };
  for (const n of nodes) visit(n.key);
}

/** Ask the model to propose a typed plan for the contract. */
export async function compilePlan(contract: TaskContract, schemaDigest?: string): Promise<CompiledPlan> {
  const proposal = await chatJSON<{ nodes?: unknown }>(
    [
      {
        role: 'system',
        content:
          'You are the mission planner. Given an objective and a capability catalog, produce a typed plan DAG. ' +
          'Return JSON only: {"nodes":[{"key":"n1","capabilityId":"cap_...","title":"...","description":"...", ' +
          '"dependsOn":["n0"],"input":{...tool args...},"riskTier":"R0|R1","verification":"how to check the output"}]} ' +
          'Rules: 3-8 nodes. Every node must use a capabilityId from the catalog. The FIRST node should usually be ' +
          'cap_dataset_digest or cap_knowledge_search for orientation. Chain data queries before reporting. ' +
          'cap_agent_task dispatches a node to a real AI employee - use it for open-ended work the employee can ' +
          'research and decide on its own (give it the goal as input.goal). ' +
          'The final node should usually be cap_report (formal report), cap_agent_task (employee synthesis) or ' +
          'cap_analysis (quick synthesis). ' +
          '"input" carries the tool args for that capability (e.g. {"sql":"SELECT ..."} for cap_data_query, ' +
          '{"goal":"..."} for cap_agent_task, {"question":"..."} for cap_super_rag, {"title":"...","sections":[...],"key_metrics":[...]} for cap_report). ' +
          'verification states how to objectively check the output. depsOn may be empty for roots.',
      },
      {
        role: 'user',
        content:
          `Objective: ${contract.objective}\nScope: ${contract.scope.join('; ')}\n` +
          `Deliverables: ${contract.deliverables.join('; ')}\n` +
          `Acceptance criteria: ${contract.acceptanceCriteria.join('; ')}\n\n` +
          (schemaDigest
            ? `Live dataset schemas (write SQL ONLY against these exact tables/columns - copy identifiers verbatim, never invent a column):\n${schemaDigest}\n\n`
            : '') +
          `Capability catalog:\n${renderCapabilityCatalog()}\n\nProduce the plan JSON.`,
      },
    ],
    { maxAttempts: 2 }
  );

  const raw = Array.isArray(proposal?.nodes) ? proposal.nodes : [];
  const nodes: PlanNode[] = [];
  for (const n of raw) {
    if (!n || typeof n !== 'object') continue;
    const rec = n as Record<string, unknown>;
    const key = String(rec.key ?? '').slice(0, 24);
    const capabilityId = String(rec.capabilityId ?? '');
    const cap = capabilityById(capabilityId);
    if (!key || !cap) continue;
    const tier = String(rec.riskTier);
    nodes.push({
      key,
      capabilityId,
      title: String(rec.title ?? cap.name).slice(0, 120),
      description: String(rec.description ?? '').slice(0, 400),
      dependsOn: Array.isArray(rec.dependsOn) ? rec.dependsOn.map(String).slice(0, 5) : [],
      input:
        rec.input && typeof rec.input === 'object' && !Array.isArray(rec.input)
          ? (rec.input as Record<string, unknown>)
          : {},
      riskTier: tier === 'R0' || tier === 'R2' ? tier : cap.riskTier,
      verification: String(rec.verification ?? 'output is non-empty and on-topic').slice(0, 300),
    });
  }

  // Deterministic fallback: the mission ALWAYS gets a working plan - the
  // objective is dispatched to a real AI employee with orientation before
  // it, so missions execute even when the planner model glitches.
  if (nodes.length === 0) {
    const fallback: PlanNode[] = [
      {
        key: 'orient',
        capabilityId: 'cap_dataset_digest',
        title: 'Orientation',
        description: 'List connected datasets for context.',
        dependsOn: [],
        input: {},
        riskTier: 'R0',
        verification: 'digest lists the datasets',
      },
      {
        key: 'work',
        capabilityId: 'cap_agent_task',
        title: 'AI Employee Execution',
        description: 'A real AI HQ employee executes the objective end to end.',
        dependsOn: ['orient'],
        input: { goal: `${contract.objective}\n\nScope: ${contract.scope.join('; ')}` },
        riskTier: 'R1',
        verification: 'employee returns a complete result',
      },
    ];
    if (contract.riskTier === 'R0') fallback[1].riskTier = 'R0';
    nodes.push(...fallback);
  }

  validatePlan(nodes, contract);

  const { createHash } = await import('crypto');
  const { canonicalJson } = await import('./contracts');
  const planHash = createHash('sha256')
    .update(canonicalJson({ objective: contract.objective, nodes }))
    .digest('hex')
    .slice(0, 32);
  return { nodes, planHash, version: '1.0' };
}

/** Topologically ordered execution waves (parallel groups). */
export function executionWaves(nodes: PlanNode[]): PlanNode[][] {
  const remaining = new Set(nodes.map((n) => n.key));
  const byKey = new Map(nodes.map((n) => [n.key, n] as const));
  const done = new Set<string>();
  const waves: PlanNode[][] = [];
  while (remaining.size > 0) {
    const wave: PlanNode[] = [];
    for (const key of remaining) {
      const node = byKey.get(key)!;
      if (node.dependsOn.every((d) => done.has(d))) wave.push(node);
    }
    if (wave.length === 0) throw new PlanValidationError('plan graph is not a DAG at wave computation');
    wave.forEach((n) => {
      remaining.delete(n.key);
      done.add(n.key);
    });
    waves.push(wave);
  }
  return waves;
}
