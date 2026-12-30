/**
 * MDRC rules evaluate — POST runs the deterministic forward chainer over a
 * domain (optionally proving a target per subject). Zero model calls.
 */
import { runForwardChain } from '@/lib/makos/mdrc/rules/engine';
import { proveGoal } from '@/lib/makos/mdrc/rules/backward';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      domainKey?: string;
      target?: { subject?: string; predicate?: string };
    };
    const domainKey = body.domainKey ?? 'procurement';
    if (body.target?.subject && body.target?.predicate) {
      const proof = await proveGoal({
        domainKey,
        subject: body.target.subject,
        predicate: body.target.predicate,
      });
      return Response.json({ ok: true, data: { mode: 'backward', proof } });
    }
    const chain = await runForwardChain({ domainKey });
    return Response.json({
      ok: true,
      data: {
        mode: 'forward',
        runId: chain.runId,
        knowledgeVersion: chain.knowledgeVersion,
        firedRules: chain.firedRules,
        derivedFactIds: chain.derivedFactIds,
        gaps: chain.gaps,
        passes: chain.passes,
        durationMs: chain.durationMs,
      },
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'evaluation failed' },
      { status: 400 },
    );
  }
}
