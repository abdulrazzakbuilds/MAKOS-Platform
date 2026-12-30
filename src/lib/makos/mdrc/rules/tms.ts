/**
 * MDRC truth maintenance — PRD §7.8. Derived facts record the rules + input facts
 * that support them. When a source fact is retracted/superseded, dependent
 * derivations are marked stale and recomputed (or retracted) — never left active.
 */

import { db } from '@/lib/db';
import { runForwardChain } from './engine';
import { trace } from '../trace';

export interface TmsOutcome {
  retractedSourceFactId: string;
  staleDerivations: string[]; // derivation ids
  affectedDerivedFacts: string[]; // fact ids
  recomputed: boolean;
  recompute?: { firedRules: number; gaps: number };
}

/** Retract a source fact and cascade through the dependency graph. */
export async function retractWithCascade(
  factId: string,
  opts: { recompute?: boolean; domainKey?: string; taskId?: string } = {},
): Promise<TmsOutcome> {
  const source = await db.mdrcFact.findUnique({ where: { id: factId } });
  if (!source) throw new Error(`fact ${factId} not found`);
  await db.mdrcFact.update({ where: { id: factId }, data: { truthStatus: 'RETRACTED' } });

  // Derivations that consumed this fact (directly).
  const direct = await db.mdrcDerivation.findMany({
    where: { inputFactIdsJson: { contains: `"${factId}"` } },
  });
  const affected = new Set<string>();
  const derivations = new Set<string>(direct.map((d) => d.id));

  // Transitive closure over derived-fact consumers (bounded).
  let frontier = direct.map((d) => d.derivedFactId);
  let guard = 0;
  while (frontier.length > 0 && guard < 50) {
    guard += 1;
    const next: string[] = [];
    for (const derivedId of frontier) {
      affected.add(derivedId);
      const consumers = await db.mdrcDerivation.findMany({
        where: { inputFactIdsJson: { contains: `"${derivedId}"` } },
      });
      for (const c of consumers) {
        derivations.add(c.id);
        if (!affected.has(c.derivedFactId)) next.push(c.derivedFactId);
      }
    }
    frontier = next;
  }

  // Mark dependent derivations stale and their facts stale.
  for (const dId of derivations) {
    await db.mdrcDerivation.update({ where: { id: dId }, data: { stale: true } });
  }
  for (const fId of affected) {
    await db.mdrcFact.update({
      where: { id: fId },
      data: { truthStatus: 'RETRACTED', supersededById: `tms:${factId}` },
    });
  }

  let recompute: TmsOutcome['recompute'];
  if (opts.recompute && opts.domainKey) {
    const rerun = await runForwardChain({ domainKey: opts.domainKey, taskId: opts.taskId });
    recompute = { firedRules: rerun.firedRules, gaps: rerun.gaps.length };
  }

  const outcome: TmsOutcome = {
    retractedSourceFactId: factId,
    staleDerivations: [...derivations],
    affectedDerivedFacts: [...affected],
    recomputed: Boolean(recompute),
    recompute,
  };
  await trace({
    taskId: opts.taskId,
    layer: 'expert',
    eventType: 'tms.retraction.cascade',
    payload: {
      factId,
      staleDerivations: outcome.staleDerivations.length,
      affectedDerivedFacts: outcome.affectedDerivedFacts.length,
      recomputed: outcome.recomputed,
    },
  });
  return outcome;
}

/** Dependency-impact view: what consumes this fact right now? (PRD §6.11) */
export async function dependentsOf(factId: string): Promise<{
  derivations: Array<{ id: string; ruleId: string; derivedFactId: string; stale: boolean }>;
}> {
  const rows = await db.mdrcDerivation.findMany({
    where: { inputFactIdsJson: { contains: `"${factId}"` } },
  });
  return {
    derivations: rows.map((r) => ({
      id: r.id,
      ruleId: `${r.ruleId}@${r.ruleVersion}`,
      derivedFactId: r.derivedFactId,
      stale: r.stale,
    })),
  };
}
