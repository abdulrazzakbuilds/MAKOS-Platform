/**
 * MDRC graph reasoner — typed relation traversal (PRD §8.2: "find all invoices
 * linked to a supplier"). Bounded n-hop over object-property facts.
 */

import { db } from '@/lib/db';
import { loadOntologySnapshot } from '../ontology';
import type { ReasoningRequest, ReasoningResult } from './registry';

type GraphOp = 'neighbors' | 'reachable' | 'connected';

export async function executeGraph(request: ReasoningRequest, t0: number): Promise<ReasoningResult> {
  const op = String(request.input.op ?? 'neighbors') as GraphOp;
  const subject = String(request.input.subject ?? '');
  const predicate = String(request.input.predicate ?? '');
  const hops = Math.min(Number(request.input.hops ?? 1), 3);
  const domainKey = request.domainKey;

  if (!subject || !domainKey) {
    return {
      kind: 'graph',
      status: 'UNKNOWN',
      evidenceRefs: [],
      detail: { op, note: 'subject and domainKey required' },
      durationMs: Date.now() - t0,
      deterministic: true,
    };
  }

  const onto = await loadOntologySnapshot(domainKey);

  try {
    if (op === 'neighbors') {
      const rows = await db.mdrcFact.findMany({
        where: { domainId: onto.domainId, subject, truthStatus: { in: ['ASSERTED', 'DERIVED', 'CONFLICT'] } },
      });
      const neighbors = rows
        .filter((r) => onto.properties[r.predicate]?.kind === 'object' || (predicate && r.predicate === predicate))
        .map((r) => ({
          predicate: r.predicate,
          target: (JSON.parse(r.objectJson) as { value: string }).value,
          factId: r.id,
        }));
      return {
        kind: 'graph',
        status: neighbors.length > 0 ? 'TRUE' : 'UNKNOWN',
        value: neighbors,
        evidenceRefs: neighbors.map((n) => n.factId),
        detail: { op, subject, hops: 1 },
        durationMs: Date.now() - t0,
        deterministic: true,
      };
    }

    if (op === 'reachable' || op === 'connected') {
      const target = String(request.input.target ?? '');
      const visited = new Set<string>([subject]);
      let frontier = [subject];
      for (let h = 0; h < hops && frontier.length > 0; h += 1) {
        const next: string[] = [];
        for (const node of frontier) {
          const rows = await db.mdrcFact.findMany({
            where: { domainId: onto.domainId, subject: node, truthStatus: { in: ['ASSERTED', 'DERIVED', 'CONFLICT'] } },
          });
          for (const r of rows) {
            const obj = JSON.parse(r.objectJson) as { value: string; datatype: string };
            if (!visited.has(obj.value)) {
              visited.add(obj.value);
              next.push(obj.value);
            }
          }
        }
        frontier = next;
      }
      const found = target ? visited.has(target) : visited.size > 1;
      return {
        kind: 'graph',
        status: found ? 'TRUE' : 'FALSE',
        value: { reachable: [...visited], hops },
        evidenceRefs: [],
        detail: { op, subject, target, hops },
        durationMs: Date.now() - t0,
        deterministic: true,
      };
    }

    return {
      kind: 'graph',
      status: 'ERROR',
      evidenceRefs: [],
      detail: { error: `unknown graph op "${op}"` },
      durationMs: Date.now() - t0,
      deterministic: false,
    };
  } catch (err) {
    return {
      kind: 'graph',
      status: 'ERROR',
      evidenceRefs: [],
      detail: { error: err instanceof Error ? err.message : String(err) },
      durationMs: Date.now() - t0,
      deterministic: false,
    };
  }
}
