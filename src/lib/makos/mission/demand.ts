/**
 * Demand graph compiler - the signature intelligence control.
 *
 * First-order demand: the outcome itself. Second-order: the capabilities
 * directly required to deliver it. Third-order: the enabling infrastructure
 * beneath those capabilities. The LLM proposes typed nodes with confidence
 * and availability status; the graph is stored as a snapshot on the mission
 * and rendered as the mission's demand view. Bounded: max depth 3, fan-out 6.
 */
import { chatJSON } from '@/lib/makos/core/llm';

export interface DemandNode {
  id: string;
  order: 1 | 2 | 3;
  label: string;
  detail: string;
  status: 'available' | 'internal' | 'missing' | 'uncertain';
  confidence: number; // 0..1
  dependsOn: string[]; // node ids
}

export interface DemandGraph {
  nodes: DemandNode[];
  truncated: boolean;
  generatedAt: string;
}

export async function compileDemandGraph(objective: string): Promise<DemandGraph> {
  const proposal = await chatJSON<{ nodes?: unknown }>(
    [
      {
        role: 'system',
        content:
          'You decompose business objectives into a demand graph of THREE tiers. Return JSON only: ' +
          '{"nodes":[{"id":"d1","order":1,"label":"...","detail":"...","status":"available|internal|missing|uncertain","confidence":0.0-1.0,"dependsOn":["d2","d3"]}]} ' +
          'Rules: exactly ONE order-1 node (the outcome). order-2 nodes are the capabilities directly required ' +
          '(analysis, data, research, reporting, people, engineering...). order-3 nodes are the enabling ' +
          'infrastructure beneath them (compute, data access, tooling, credentials, review, budget...). ' +
          'order-1 depends on every order-2; each order-2 depends on its order-3 enablers. ' +
          'Maximum 10 order-2 and 12 order-3 nodes. status: "available"=already exists in this platform, ' +
          '"internal"=exists in the org but must be arranged, "missing"=gap, "uncertain"=unknown. ' +
          'Be concrete to the objective - no generic filler nodes.',
      },
      {
        role: 'user',
        content: `Objective: ${objective.slice(0, 2000)}\n\nProduce the demand graph JSON.`,
      },
    ],
    { maxAttempts: 2 }
  );

  const raw = Array.isArray(proposal?.nodes) ? proposal.nodes : [];
  const nodes: DemandNode[] = [];
  for (const n of raw) {
    if (!n || typeof n !== 'object') continue;
    const rec = n as Record<string, unknown>;
    const order = Number(rec.order);
    if (order !== 1 && order !== 2 && order !== 3) continue;
    const label = String(rec.label ?? '').slice(0, 120);
    if (!label) continue;
    const status = ['available', 'internal', 'missing', 'uncertain'].includes(String(rec.status))
      ? (String(rec.status) as DemandNode['status'])
      : 'uncertain';
    const deps = Array.isArray(rec.dependsOn)
      ? rec.dependsOn.map(String).slice(0, 6)
      : [];
    nodes.push({
      id: String(rec.id ?? `d${nodes.length + 1}`).slice(0, 24),
      order: order as 1 | 2 | 3,
      label,
      detail: String(rec.detail ?? '').slice(0, 400),
      status,
      confidence: Math.min(1, Math.max(0, Number(rec.confidence) || 0.5)),
      dependsOn: deps,
    });
  }

  // Deterministic normalization: enforce exactly one order-1 node if possible.
  const first = nodes.filter((n) => n.order === 1).slice(0, 1);
  const second = nodes.filter((n) => n.order === 2).slice(0, 10);
  const third = nodes.filter((n) => n.order === 3).slice(0, 12);
  let normalized = [...first, ...second, ...third];
  if (first.length === 0) {
    normalized = [
      {
        id: 'd1',
        order: 1,
        label: objective.slice(0, 100),
        detail: 'The stated outcome itself.',
        status: 'uncertain',
        confidence: 1,
        dependsOn: second.map((n) => n.id).slice(0, 6),
      },
      ...normalized,
    ];
  }
  // Fan-out guard.
  normalized.forEach((n) => {
    n.dependsOn = n.dependsOn.filter((d) => normalized.some((m) => m.id === d)).slice(0, 6);
  });

  return {
    nodes: normalized,
    truncated: raw.length > normalized.length,
    generatedAt: new Date().toISOString(),
  };
}
