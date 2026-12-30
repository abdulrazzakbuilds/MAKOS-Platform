/**
 * MDRC plan validation - PRD §10.3: cycles, missing capabilities, unsatisfied
 * preconditions, policy restrictions. Invalid plans are rejected before
 * execution, never "best-effort" executed.
 */

import { getCapability } from '../capabilities/registry';
import type { RiskClass } from '../kernel';

export interface PlanNode {
  key: string;
  kind: 'capability' | 'method';
  capabilityKey: string;
  inputs: Record<string, string>;
  postcondition: string;
  riskClass: RiskClass;
  sideEffects: boolean;
}

export interface PlanEdge {
  from: string;
  to: string;
}

export interface PlanIssue {
  code:
    | 'MISSING_NODE'
    | 'UNKNOWN_CAPABILITY'
    | 'CAPABILITY_DISABLED'
    | 'CYCLE'
    | 'ORPHAN_INPUT'
    | 'MISSING_INPUT'
    | 'HIGH_IMPACT_UNAPPROVED';
  detail: string;
}

export async function validatePlan(
  nodes: PlanNode[],
  edges: PlanEdge[],
  goal: { constraints?: { autonomyLevel?: string } },
): Promise<{ valid: boolean; issues: PlanIssue[] }> {
  const issues: PlanIssue[] = [];
  const keys = new Set(nodes.map((n) => n.key));

  for (const e of edges) {
    if (!keys.has(e.from)) issues.push({ code: 'MISSING_NODE', detail: `edge from unknown node ${e.from}` });
    if (!keys.has(e.to)) issues.push({ code: 'MISSING_NODE', detail: `edge to unknown node ${e.to}` });
  }

  for (const n of nodes) {
    if (n.kind === 'capability') {
      const cap = await getCapability(n.capabilityKey);
      if (!cap) {
        issues.push({ code: 'UNKNOWN_CAPABILITY', detail: `node ${n.key} binds unregistered capability ${n.capabilityKey}` });
        continue;
      }
      // Input contract: required fields must be present (interpolated or literal).
      for (const field of Object.keys(cap.inputSchema)) {
        if (n.inputs[field] === undefined || n.inputs[field] === '') {
          issues.push({ code: 'MISSING_INPUT', detail: `node ${n.key} missing input "${field}" for ${n.capabilityKey}` });
        }
      }
      // High-impact capabilities need approval headroom in the plan (PRD §13.3).
      if (
        (n.riskClass === 'IRREVERSIBLE_OR_HIGH_IMPACT' || n.riskClass === 'PRIVILEGED_SYSTEM_OPERATION') &&
        goal.constraints?.autonomyLevel &&
        goal.constraints.autonomyLevel < 'A4'
      ) {
        issues.push({
          code: 'HIGH_IMPACT_UNAPPROVED',
          detail: `node ${n.key} is ${n.riskClass} but task autonomy is ${goal.constraints.autonomyLevel} (<A4)`,
        });
      }
    }
  }

  // Cycle detection: Kahn's algorithm.
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    indeg.set(n.key, 0);
    adj.set(n.key, []);
  }
  for (const e of edges) {
    if (adj.has(e.from)) adj.get(e.from)!.push(e.to);
    if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const queue = [...indeg.entries()].filter(([, d]) => d === 0).map(([k]) => k);
  let processed = 0;
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    processed += 1;
    for (const next of adj.get(cur) ?? []) {
      indeg.set(next, (indeg.get(next) ?? 1) - 1);
      if ((indeg.get(next) ?? 0) === 0) queue.push(next);
    }
  }
  if (processed < nodes.length) {
    issues.push({ code: 'CYCLE', detail: `plan contains a dependency cycle (${nodes.length - processed} nodes unreachable)` });
  }

  return { valid: issues.length === 0, issues };
}

/** Topological order of a validated plan (deterministic: key tie-break). */
export function topoOrder(nodes: PlanNode[], edges: PlanEdge[]): string[] {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    indeg.set(n.key, 0);
    adj.set(n.key, []);
  }
  for (const e of edges) {
    if (adj.has(e.from)) adj.get(e.from)!.push(e.to);
    if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const ready = [...indeg.entries()].filter(([, d]) => d === 0).map(([k]) => k).sort();
  const order: string[] = [];
  while (ready.length > 0) {
    const cur = ready.shift() as string;
    order.push(cur);
    const nexts = (adj.get(cur) ?? []).sort();
    for (const next of nexts) {
      indeg.set(next, (indeg.get(next) ?? 1) - 1);
      if ((indeg.get(next) ?? 0) === 0) {
        ready.push(next);
        ready.sort();
      }
    }
  }
  return order;
}
