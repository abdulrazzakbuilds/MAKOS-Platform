/**
 * MDRC reason — POST dispatches to the reasoner portfolio via the
 * meta-reasoner (proof | rule-compliance | calculation | temporal-window |
 * relationships | bounded-choice). PRD §8.
 */
import { runReasoner, planReasoning } from '@/lib/makos/mdrc/reasoners/registry';
import type { ReasoningRequest } from '@/lib/makos/mdrc/reasoners/registry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      shape?: 'proof' | 'rule-compliance' | 'calculation' | 'temporal-window' | 'relationships' | 'bounded-choice';
      domainKey?: string;
      input?: Record<string, unknown>;
      kind?: ReasoningRequest['kind'];
      constraints?: { maxRuntimeMs?: number; maxDepth?: number };
    };
    const domainKey = body.domainKey ?? 'procurement';
    const plan = planReasoning({ shape: body.shape ?? 'rule-compliance', domainKey });
    const reasoningRequest: ReasoningRequest = {
      kind: body.kind ?? (plan[0]?.reasonerId.includes('numeric') ? 'numeric-financial' : 'deductive-rules'),
      domainKey,
      input: body.input ?? {},
      constraints: body.constraints,
    };
    const result = await runReasoner(reasoningRequest);
    return Response.json({ ok: true, data: { metaPlan: plan, result } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'reasoning failed' },
      { status: 400 },
    );
  }
}
