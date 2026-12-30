/**
 * MAKOS MCTX API — POST /api/makos/mctx/query
 *
 * Build a token-budgeted, source-traceable context bundle from the compiled
 * artifact (the community `.mctx` contract): query + profile + budget →
 * smallest sufficient evidence set with locators, omissions, sufficiency
 * state and an HMAC expansion handle.
 */
import { queryContext } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      query?: string;
      profileId?: string;
      taskType?: 'coding' | 'qa' | 'research' | 'analysis' | 'handoff';
      detailLevel?: 'map' | 'structure' | 'evidence';
      tokenBudget?: number;
      audience?: 'operator' | 'agent';
      maxDependencyHops?: number;
    };
    const query = (body.query ?? '').trim();
    if (!query) {
      return Response.json({ ok: false, error: 'query is required' }, { status: 400 });
    }
    if (body.tokenBudget !== undefined && (body.tokenBudget < 100 || body.tokenBudget > 200000)) {
      return Response.json({ ok: false, error: 'tokenBudget must be 100..200000' }, { status: 400 });
    }
    const bundle = queryContext({
      query,
      profileId: body.profileId,
      taskType: body.taskType,
      detailLevel: body.detailLevel,
      tokenBudget: body.tokenBudget,
      audience: body.audience,
      maxDependencyHops: body.maxDependencyHops,
    });
    return Response.json({ ok: true, data: bundle });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX query failed' },
      { status: 500 }
    );
  }
}
