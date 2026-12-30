/**
 * Mission detail API - GET one mission (contract, demand, plan, nodes,
 * evidence), DELETE a mission.
 */
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const mission = await db.makosMission.findUnique({
    where: { id },
    include: {
      nodes: { orderBy: { idx: 'asc' } },
      evidence: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!mission) return Response.json({ error: 'mission not found' }, { status: 404 });
  return Response.json({ mission });
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const existing = await db.makosMission.findUnique({ where: { id }, select: { state: true } });
  if (!existing) return Response.json({ error: 'mission not found' }, { status: 404 });
  if (existing.state === 'running' || existing.state === 'scheduled') {
    return Response.json({ error: 'cannot delete a scheduled/running mission' }, { status: 409 });
  }
  await db.makosMission.delete({ where: { id } });
  return Response.json({ ok: true });
}
