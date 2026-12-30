/**
 * MAKOS AI HQ API — PATCH (status, persona, budget, permissions) /
 * DELETE (offboard) one employee.
 */
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const STATUSES = ['active', 'idle', 'paused', 'offboarded'];

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const existing = await db.hqEmployee.findUnique({ where: { id } });
  if (!existing) return Response.json({ ok: false, error: 'Employee not found' }, { status: 404 });

  const data: Record<string, unknown> = {};
  if (typeof body.status === 'string' && STATUSES.includes(body.status)) {
    if (existing.status !== 'offboarded' || body.status !== 'offboarded') {
      data.status = body.status;
    }
  }
  if (typeof body.title === 'string' && body.title.trim()) data.title = body.title.trim();
  if (typeof body.persona === 'string') data.persona = body.persona;
  if (typeof body.budgetCents === 'number' && body.budgetCents >= 0) data.budgetCents = body.budgetCents;
  if (body.permissions && typeof body.permissions === 'object') {
    data.permissionsJson = JSON.stringify(body.permissions);
  }
  if (typeof body.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.avatarColor)) {
    data.avatarColor = body.avatarColor;
  }

  if (Object.keys(data).length === 0) {
    return Response.json({ ok: false, error: 'Nothing to update' }, { status: 400 });
  }

  const updated = await db.hqEmployee.update({ where: { id }, data });

  if (data.status && data.status !== existing.status) {
    const note =
      data.status === 'paused'
        ? `Paused ${updated.name}.`
        : data.status === 'offboarded'
          ? `Offboarded ${updated.name}.`
          : `Resumed ${updated.name}.`;
    await db.hqActivity.create({
      data: { kind: 'budget', actor: 'operator', color: updated.avatarColor, message: note },
    });
  }

  return Response.json({ ok: true, data: { id: updated.id, status: updated.status } });
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const existing = await db.hqEmployee.findUnique({ where: { id } });
  if (!existing) return Response.json({ ok: false, error: 'Employee not found' }, { status: 404 });

  await db.hqEmployee.update({
    where: { id },
    data: { status: 'offboarded', managerId: null },
  });
  await db.hqTask.updateMany({ where: { assigneeId: id }, data: { assigneeId: null, status: 'backlog' } });
  await db.hqActivity.create({
    data: {
      kind: 'hire',
      actor: 'operator',
      color: '#f43f5e',
      message: `Offboarded ${existing.name} — tasks returned to backlog.`,
    },
  });
  return Response.json({ ok: true, data: { id } });
}
