/**
 * MDRC goal compiler + plan compiler — PRD §10. A goal compiles into a typed
 * task DAG (nodes + edges), validated before execution. LLM-generated plans
 * would enter as candidate methods through the same validation — never direct.
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  planId,
  type SnapshotRefs,
  type TaskClass,
} from '../kernel';
import {
  compileMethod,
  findMethodsForGoal,
  loadMethod,
  type MethodSubtask,
  type PublishedMethod,
} from './methods';
import { getCapability } from '../capabilities/registry';
import { validatePlan, type PlanIssue, type PlanNode, type PlanEdge } from './validate';
import { loadOntologySnapshot } from '../ontology';
import { trace } from '../trace';

export interface GoalSpec {
  domainKey: string;
  /** Target predicate the task must establish, e.g. `audit.completed`. */
  goalPredicate: string;
  goalArgs: Record<string, string>;
  origin: string;
  requestedBy: string;
  constraints?: {
    autonomyLevel?: 'A0' | 'A1' | 'A2' | 'A3' | 'A4';
    deadline?: string;
    dataResidency?: string[];
    maxExternalCostMinor?: number;
  };
  requiredVerification?: string[];
}

export interface CompiledPlan {
  id: string;
  methodId: string;
  methodVersion: string;
  nodes: PlanNode[];
  edges: PlanEdge[];
  valid: boolean;
  issues: PlanIssue[];
  snapshots: SnapshotRefs;
  taskClass: TaskClass;
  estimatedCostMinor: number;
  createdAt: string;
}

const MAX_DEPTH = 8;

/** Compile a goal into a validated plan (recursive HTN decomposition). */
export async function compileGoal(goal: GoalSpec, taskId?: string): Promise<CompiledPlan> {
  const onto = await loadOntologySnapshot(goal.domainKey);
  const domain = await db.mdrcDomain.findFirst({ where: { key: goal.domainKey } });
  if (!domain) throw new MdrcError('NOT_FOUND', `domain "${goal.domainKey}" not active`);

  const methods = await findMethodsForGoal(domain.id, goal.goalPredicate);
  if (methods.length === 0) {
    // Unknown goal → NEEDS_DOMAIN_KNOWLEDGE, never an improvised plan (PRD §10.2/§18.3).
    await trace({
      taskId,
      layer: 'planner',
      eventType: 'planner.no_method',
      payload: { goalPredicate: goal.goalPredicate, domainKey: goal.domainKey },
    });
    throw new MdrcError(
      'NEEDS_DOMAIN_KNOWLEDGE',
      `no registered task method achieves "${goal.goalPredicate}" in domain "${goal.domainKey}"`,
      { goal },
    );
  }

  const method = methods[0];
  const nodes: PlanNode[] = [];
  const edges: PlanEdge[] = [];

  await decompose(method, goal, nodes, edges, [], 0, new Set([method.id]));

  const { valid, issues } = await validatePlan(nodes, edges, goal);
  const snapshots: SnapshotRefs = {
    knowledge: onto.knowledgeVersion,
    policy: 'policy:1',
    capability: 'caps:1',
  };
  const estimatedCostMinor = nodes.reduce(
    (acc, n) => acc + (n.kind === 'capability' ? 0 : 0), // deterministic internal caps cost 0 external
    0,
  );

  const plan: CompiledPlan = {
    id: planId(),
    methodId: method.id,
    methodVersion: method.version,
    nodes,
    edges,
    valid,
    issues,
    snapshots,
    taskClass: 'KNOWN_PROCEDURE',
    estimatedCostMinor,
    createdAt: new Date().toISOString(),
  };

  if (!valid) {
    // Invalid plans are rejected before execution (PRD §2.3.8, §27.5).
    await db.mdrcPlan.create({
      data: {
        id: plan.id,
        taskId: taskId ?? '',
        version: 1,
        nodesJson: JSON.stringify(nodes),
        edgesJson: JSON.stringify(edges),
        valid: false,
        validationJson: JSON.stringify(issues),
        methodId: method.id,
      },
    });
    throw new MdrcError('INVALID_PLAN', `plan failed validation`, { issues, goalPredicate: goal.goalPredicate });
  }

  await db.mdrcPlan.create({
    data: {
      id: plan.id,
      taskId: taskId ?? '',
      version: 1,
      nodesJson: JSON.stringify(nodes),
      edgesJson: JSON.stringify(edges),
      valid: true,
      validationJson: JSON.stringify(issues),
      methodId: method.id,
    },
  });
  await trace({
    taskId,
    layer: 'planner',
    eventType: 'plan.compiled',
    payload: {
      planId: plan.id,
      method: `${method.id}@${method.version}`,
      nodes: nodes.length,
      edges: edges.length,
      snapshots,
    },
  });
  return plan;
}

/** Recursive decomposition of a method into primitive capability nodes.
 *  Returns the node keys created for this method (used to resolve deps on
 *  composite subtasks: a dependency on a composite points at every node of its
 *  expansion — a safe superset that keeps the DAG correct). */
async function decompose(
  method: PublishedMethod,
  goal: GoalSpec,
  nodes: PlanNode[],
  edges: PlanEdge[],
  scopePrefix: string[],
  depth: number,
  visited: Set<string>,
): Promise<string[]> {
  if (depth > MAX_DEPTH) {
    throw new MdrcError('INVALID_PLAN', `decomposition depth exceeded ${MAX_DEPTH} at ${method.id}`);
  }
  const nodeKeysBySubtaskId = new Map<string, string[]>();
  const order: string[] = [];

  for (const sub of method.subtasks) {
    const nodeKey = [...scopePrefix, sub.id].join('.');
    if (sub.capability) {
      const cap = await getCapability(sub.capability);
      nodes.push({
        key: nodeKey,
        kind: 'capability',
        capabilityKey: sub.capability,
        inputs: interpolate(sub.inputs ?? {}, goal.goalArgs),
        postcondition: sub.postcondition ?? '',
        riskClass: cap?.riskClass ?? 'READ_ONLY',
        sideEffects: cap?.sideEffects ?? false,
      });
      nodeKeysBySubtaskId.set(sub.id, [nodeKey]);
    } else if (sub.method) {
      if (visited.has(sub.method)) {
        throw new MdrcError('INVALID_PLAN', `recursive method reference ${sub.method} (cycle)`);
      }
      const child = await loadMethod(sub.method);
      if (!child) {
        throw new MdrcError('INVALID_PLAN', `subtask references unknown method "${sub.method}"`);
      }
      const validated = compileMethod(child);
      const created = await decompose(
        validated,
        goal,
        nodes,
        edges,
        [...scopePrefix, sub.id],
        depth + 1,
        new Set([...visited, sub.method]),
      );
      nodeKeysBySubtaskId.set(sub.id, created);
    }
    order.push(sub.id);
  }

  // Resolve dependencies after all subtasks exist (deps may point forward).
  for (const sub of method.subtasks) {
    const toKeys = nodeKeysBySubtaskId.get(sub.id) ?? [];
    for (const dep of sub.dependsOn ?? []) {
      const fromKeys = nodeKeysBySubtaskId.get(dep) ?? [];
      for (const from of fromKeys) {
        for (const to of toKeys) {
          edges.push({ from, to });
        }
      }
    }
  }
  return [...new Set(order.flatMap((id) => nodeKeysBySubtaskId.get(id) ?? []))];
}

function interpolate(
  inputs: Record<string, string>,
  goalArgs: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(inputs)) {
    out[k] = v.replace(/\{\{(\w+)\}\}/g, (_, arg: string) => goalArgs[arg] ?? '');
  }
  return out;
}
