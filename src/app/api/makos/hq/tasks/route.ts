/**
 * MAKOS AI HQ API — tasks.
 * GET  /api/makos/hq/tasks → list
 * POST /api/makos/hq/tasks → create a ticket (optionally assigned)
 */
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const STATUSES = ['backlog', 'queued', 'active', 'review', 'done', 'blocked', 'interrupted'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

export async function GET() {
  const tasks = await db.hqTask.findMany({
    orderBy: { updatedAt: 'desc' },
    take: 80,
    include: {
      assignee: { select: { id: true, name: true, avatarColor: true } },
      goal: { select: { id: true, title: true } },
    },
  });
  return Response.json({ ok: true, data: tasks });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) return Response.json({ ok: false, error: 'Field "title" is required' }, { status: 400 });

  const priority = PRIORITIES.includes(String(body.priority)) ? String(body.priority) : 'medium';
  const assigneeId = typeof body.assigneeId === 'string' && body.assigneeId ? body.assigneeId : null;
  const goalId = typeof body.goalId === 'string' && body.goalId ? body.goalId : null;
  const totalStepsRaw = Number(body.totalSteps);
  const totalSteps =
    Number.isFinite(totalStepsRaw) && totalStepsRaw > 0
      ? Math.min(500, Math.floor(totalStepsRaw))
      : 0;
  const tags = Array.isArray(body.tags)
    ? body.tags.filter((t): t is string => typeof t === 'string').slice(0, 6)
    : [];

  try {
    const task = await db.hqTask.create({
      data: {
        title,
        description: typeof body.description === 'string' ? body.description : '',
        priority,
        assigneeId,
        goalId,
        tagsJson: JSON.stringify(tags),
        status: assigneeId ? 'queued' : 'backlog',
        totalSteps,
      },
    });

    const assignee = assigneeId
      ? await db.hqEmployee.findUnique({ where: { id: assigneeId } })
      : null;
    await db.hqActivity.create({
      data: {
        kind: 'task',
        actor: 'operator',
        color: assignee?.avatarColor ?? '#5eead4',
        message: `Created "${title}"${assignee ? ` for ${assignee.name}` : ''}.`,
        taskId: task.id,
      },
    });

    return Response.json({ ok: true, data: task });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Task creation failed' },
      { status: 500 }
    );
  }
}
