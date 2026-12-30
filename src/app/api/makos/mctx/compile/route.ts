/**
 * MAKOS MCTX API - POST /api/makos/mctx/compile
 *
 * Compile (or incrementally refresh) the MAKOS workspace `.mctx` artifact
 * from the existing Super RAG corpus. Additive and idempotent: unchanged
 * sources reuse their revisions; a no-change compile creates no generation.
 */
import { compileWorkspace, mctxStatus } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      limitKnowledgeDocs?: number;
      limitDocuments?: number;
    };
    const result = await compileWorkspace({
      limitKnowledgeDocs: typeof body.limitKnowledgeDocs === 'number' ? body.limitKnowledgeDocs : undefined,
      limitDocuments: typeof body.limitDocuments === 'number' ? body.limitDocuments : undefined,
    });
    return Response.json({ ok: true, data: { ...result, status: mctxStatus() } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX compile failed' },
      { status: 500 }
    );
  }
}
