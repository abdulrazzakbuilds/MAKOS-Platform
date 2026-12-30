/**
 * MAKOS AI HQ API — PATCH one task (assign, status, priority) / DELETE.
 * PATCH status=done runs the acceptance gate (goal progress + activity).
 */
import { db } from '@/lib/db';
import { acceptTask } from '@/lib/makos/hq/engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const STATUSES = ['backlog', 'queued', 'active', 'review', 'done', 'blocked'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const existing = await db.hqTask.findUnique({ where: { id } });
  if (!existing) return Response.json({ ok: false, error: 'Task not found' }, { status: 404 });

  const data: Record<string, unknown> = {};
  if (typeof body.assigneeId === 'string' || body.assigneeId === null) {
    data.assigneeId = body.assigneeId || null;
    if (existing.status === 'backlog' && body.assigneeId) data.status = 'queued';
  }
  if (typeof body.priority === 'string' && PRIORITIES.includes(body.priority)) {
    data.priority = body.priority;
  }
  if (typeof body.status === 'string' && STATUSES.includes(body.status)) {
    if (existing.status === 'active' && body.status === 'active') {
      // allow, no-op
    }
    data.status = body.status;
    if (body.status === 'done') data.completedAt = new Date();
    data.lockedAt = null;
  }

  if (Object.keys(data).length === 0) {
    return Response.json({ ok: false, error: 'Nothing to update' }, { status: 400 });
  }

  const updated = await db.hqTask.update({ where: { id }, data });

  if (body.status === 'done') {
    await acceptTask(id).catch(() => undefined);
  } else if (data.assigneeId) {
    const emp = await db.hqEmployee.findUnique({ where: { id: String(data.assigneeId) } });
    if (emp) {
      await db.hqActivity.create({
        data: {
          kind: 'task',
          actor: 'operator',
          color: emp.avatarColor,
          message: `Assigned "${updated.title}" to ${emp.name}.`,
          taskId: id,
        },
      });
    }
  }

  return Response.json({ ok: true, data: updated });
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const existing = await db.hqTask.findUnique({ where: { id } });
  if (!existing) return Response.json({ ok: false, error: 'Task not found' }, { status: 404 });
  await db.hqTask.delete({ where: { id } });
  return Response.json({ ok: true, data: { id } });
}
