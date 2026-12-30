/**
 * MAKOS AI HQ API — company goals.
 * GET   → list with task counts
 * POST  → create
 * PATCH → update progress / status
 */
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const goals = await db.hqGoal.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { tasks: true } } },
  });
  return Response.json({ ok: true, data: goals });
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

  const goal = await db.hqGoal.create({
    data: {
      title,
      description: typeof body.description === 'string' ? body.description : '',
      metric: typeof body.metric === 'string' ? body.metric : '',
      target: typeof body.target === 'number' ? body.target : 100,
    },
  });
  await db.hqActivity.create({
    data: { kind: 'goal', actor: 'operator', color: '#10b981', message: `New company goal: "${title}".` },
  });
  return Response.json({ ok: true, data: goal });
}

export async function PATCH(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return Response.json({ ok: false, error: 'Field "id" is required' }, { status: 400 });

  const data: Record<string, unknown> = {};
  if (typeof body.current === 'number') data.current = Math.max(0, body.current);
  if (typeof body.target === 'number') data.target = Math.max(1, body.target);
  if (typeof body.status === 'string' && ['active', 'achieved', 'retired'].includes(body.status)) {
    data.status = body.status;
  }
  const updated = await db.hqGoal.update({ where: { id }, data }).catch(() => null);
  if (!updated) return Response.json({ ok: false, error: 'Goal not found' }, { status: 404 });
  return Response.json({ ok: true, data: updated });
}
