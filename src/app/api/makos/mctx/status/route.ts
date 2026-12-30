/**
 * MAKOS MCTX API - GET /api/makos/mctx/status
 *
 * The Context Intelligence core status: format identity (application_id
 * 1296258136), active generation, corpus counts, feature flags. The control
 * plane for the .mctx artifact compiled from the Super RAG corpus.
 */
import { mctxStatus } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    return Response.json({ ok: true, data: mctxStatus() });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX status failed' },
      { status: 500 }
    );
  }
}
