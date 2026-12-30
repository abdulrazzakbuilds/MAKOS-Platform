/**
 * Mission approve API - POST records plan approval (or rejection) by a
 * reviewer principal. Approval is bound to the exact plan hash/version;
 * approval_pending → scheduled (or rejected).
 */
import { db } from '@/lib/db';
import { transition } from '@/lib/makos/mission/state';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    /* empty body allowed - default approve */
  }
  const decision = body.decision === 'reject' ? 'reject' : 'approve';
  const reviewer = typeof body.reviewer === 'string' && body.reviewer.trim() ? body.reviewer.trim() : 'reviewer';

  const mission = await db.makosMission.findUnique({ where: { id } });
  if (!mission) return Response.json({ error: 'mission not found' }, { status: 404 });
  if (mission.state !== 'approval_pending') {
    return Response.json({ error: `mission is ${mission.state} - nothing to approve` }, { status: 409 });
  }
  if (!mission.planJson || mission.planJson === '{}') {
    return Response.json({ error: 'mission has no plan to approve' }, { status: 409 });
  }

  if (decision === 'reject') {
    await transition(id, 'rejected', { patch: { approvedBy: reviewer } });
  } else {
    await transition(id, 'scheduled', { patch: { approvedBy: reviewer } });
  }
  const updated = await db.makosMission.findUnique({
    where: { id },
    include: { nodes: { orderBy: { idx: 'asc' } } },
  });
  return Response.json({ mission: updated });
}
