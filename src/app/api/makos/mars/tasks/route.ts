/**
 * MAKOS API — /api/makos/mars/tasks
 * GET → TaskRun[] | POST {type, payload, title?} → TaskRun
 */
import { listTasks, runTask } from '@/lib/makos/mars/runner';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

const VALID_TYPES = ['report', 'summarize', 'fetch', 'insight'] as const;

export async function GET() {
  try {
    return Response.json(await listTasks());
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list tasks' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const type = typeof body.type === 'string' ? body.type : '';
  if (!(VALID_TYPES as readonly string[]).includes(type)) {
    return Response.json(
      { error: `Field "type" must be one of ${VALID_TYPES.join(', ')}` },
      { status: 400 }
    );
  }
  const payload =
    body.payload && typeof body.payload === 'object'
      ? (body.payload as Record<string, unknown>)
      : {};
  const title = typeof body.title === 'string' ? body.title : undefined;

  try {
    const task = await runTask(
      type as (typeof VALID_TYPES)[number],
      payload as Parameters<typeof runTask>[1],
      title
    );
    const status = task.status === 'error' ? 400 : 200;
    return Response.json(task, { status });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Task failed' },
      { status: 500 }
    );
  }
}
