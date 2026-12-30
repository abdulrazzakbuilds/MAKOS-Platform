/**
 * Mission accept API — POST records the separate human acceptance decision.
 * Only a reviewer distinct from the mission creator may accept. Acceptance
 * is the final gate before `completed` — it happens AFTER verification, and
 * the verdict, acceptor identity and rationale are persisted with the record.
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
    /* defaults */
  }
  const decision = body.decision === 'reject' ? 'reject' : 'accept';
  const acceptor =
    typeof body.reviewer === 'string' && body.reviewer.trim() ? body.reviewer.trim() : 'reviewer';
  const note = typeof body.note === 'string' ? body.note.slice(0, 1000) : '';

  const mission = await db.makosMission.findUnique({ where: { id } });
  if (!mission) return Response.json({ error: 'mission not found' }, { status: 404 });
  if (mission.state !== 'acceptance_pending') {
    return Response.json({ error: `mission is ${mission.state} — not awaiting acceptance` }, { status: 409 });
  }
  // Role separation: creator cannot accept their own mission.
  if (decision === 'accept' && acceptor === mission.createdBy) {
    return Response.json(
      { error: 'acceptance requires a reviewer distinct from the mission creator' },
      { status: 403 }
    );
  }

  if (decision === 'reject') {
    await transition(id, 'rejected', {
      patch: { acceptedBy: acceptor, acceptNote: note, verdict: 'rejected' },
    });
  } else {
    await transition(id, 'completed', {
      patch: { acceptedBy: acceptor, acceptNote: note, verdict: 'accepted' },
    });
    await db.missionEvidence.create({
      data: {
        missionId: id,
        nodeKey: '',
        kind: 'acceptance',
        content: `Accepted by ${acceptor}${note ? ` — ${note}` : ''}`,
        refsJson: '[]',
      },
    });
  }

  const updated = await db.makosMission.findUnique({
    where: { id },
    include: { nodes: { orderBy: { idx: 'asc' } }, evidence: { orderBy: { createdAt: 'asc' } } },
  });
  return Response.json({ mission: updated });
}
