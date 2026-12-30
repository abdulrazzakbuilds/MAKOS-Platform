/** MDRC decisions score - POST scores against an ordered scale via the chain. */
import { kevLocal, deterministicFallback } from '@/lib/makos/mdrc/decisions/kev';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      question?: string;
      scale?: string[];
      domainKey?: string;
      taskId?: string;
    };
    if (!body.question || !body.scale) return Response.json({ ok: false, error: 'question and scale required' }, { status: 400 });
    const state = { domainKey: body.domainKey ?? 'procurement', taskId: body.taskId, context: {} };
    if (await kevLocal.available()) {
      const result = await kevLocal.score({ state, question: body.question, scale: body.scale });
      if (result.status !== 'PROVIDER_UNAVAILABLE') return Response.json({ ok: true, data: result });
    }
    const result = await deterministicFallback({ escalate: true }).score({ state, question: body.question, scale: body.scale });
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'decision failed' },
      { status: 400 },
    );
  }
}
