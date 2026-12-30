/**
 * MDRC decisions choice — POST asks the decision-provider chain (KEV local if
 * configured → deterministic fallback). Hard policy filtering must be applied
 * by the caller BEFORE this endpoint (candidates here are pre-filtered).
 */
import { decide } from '@/lib/makos/mdrc/decisions/kev';
import type { DecisionCandidate } from '@/lib/makos/mdrc/decisions/provider';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      question?: string;
      candidates?: DecisionCandidate[];
      criteria?: Record<string, string>;
      domainKey?: string;
      taskId?: string;
      tieBreak?: 'local_first' | 'cheapest' | 'lowest_risk' | 'none';
    };
    if (!body.question || !body.candidates || body.candidates.length === 0) {
      return Response.json({ ok: false, error: 'question and candidates are required' }, { status: 400 });
    }
    const result = await decide({
      state: { domainKey: body.domainKey ?? 'procurement', taskId: body.taskId, context: {} },
      question: body.question,
      candidates: body.candidates,
      criteria: body.criteria,
      fallback: { tieBreak: body.tieBreak ?? 'local_first', escalate: true },
    });
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'decision failed' },
      { status: 400 },
    );
  }
}
