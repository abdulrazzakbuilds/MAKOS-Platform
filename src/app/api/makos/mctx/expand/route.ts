/**
 * MAKOS MCTX API — POST /api/makos/mctx/expand
 *
 * Expand an opaque HMAC-signed handle to a deeper context level. Handles are
 * integrity tokens, not authorization: the caller's CURRENT visibility is
 * re-applied on every expansion (stale handles return MCTX_STALE_HANDLE).
 */
import { expandHandle } from '@/lib/makos/mctx/service';
import { MctxError } from '@/lib/makos/mctx/constants';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      handle?: string;
      additionalBudget?: number;
      audience?: 'operator' | 'agent';
    };
    if (!body.handle) {
      return Response.json({ ok: false, error: 'handle is required' }, { status: 400 });
    }
    const bundle = expandHandle(body.handle, {
      additionalBudget: body.additionalBudget,
      audience: body.audience,
    });
    return Response.json({ ok: true, data: bundle });
  } catch (err) {
    if (err instanceof MctxError) {
      return Response.json(
        { ok: false, error: err.message, code: err.code, details: err.details },
        { status: err.code === 'MCTX_STALE_HANDLE' ? 409 : 400 }
      );
    }
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX expand failed' },
      { status: 500 }
    );
  }
}
