/**
 * MAKOS Super RAG API - POST /api/makos/venus/superrag
 *
 * The full pipeline in one governed call:
 *   plan (Octopus X) → lanes (Key Map / BM25 / SQL / graph / Spider crawl)
 *   → fusion (RRF) → rerank → evidence pack → grounded synthesis
 *   → verify (citation checks) → memory proposals.
 *
 * GET  → memory proposals (the approval queue).
 * PATCH→ approve / reject a proposal.
 */
import { superRagAnswer } from '@/lib/makos/venus/superrag';
import { listProposals, approveProposal, rejectProposal, proposalStats } from '@/lib/makos/venus/memory-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 180;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      question?: string;
      topK?: number;
      autoApproveMemories?: boolean;
      audience?: 'operator' | 'agent';
    };
    const question = (body.question ?? '').trim();
    if (!question) {
      return Response.json({ ok: false, error: 'question is required' }, { status: 400 });
    }
    const result = await superRagAnswer({
      question,
      topK: typeof body.topK === 'number' ? body.topK : undefined,
      autoApproveMemories: body.autoApproveMemories ?? false,
      audience: body.audience === 'agent' ? 'agent' : 'operator',
    });
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Super RAG failed' },
      { status: 500 }
    );
  }
}

export async function GET() {
  const [proposals, stats] = await Promise.all([listProposals(), proposalStats()]);
  return Response.json({ ok: true, data: { proposals, stats } });
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as { id?: string; decision?: string };
    if (!body.id || !body.decision) {
      return Response.json({ ok: false, error: 'id and decision are required' }, { status: 400 });
    }
    const draft =
      body.decision === 'approve'
        ? await approveProposal(body.id)
        : await rejectProposal(body.id);
    return Response.json({ ok: true, data: draft });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Decision failed' },
      { status: 400 }
    );
  }
}
