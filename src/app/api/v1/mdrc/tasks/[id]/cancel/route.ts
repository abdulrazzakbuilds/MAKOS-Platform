/** MDRC cancel - POST cancels the task and marks its execution interrupted-safe. */
import { cancelTask } from '@/lib/makos/mdrc/api';
import { interruptExecution } from '@/lib/makos/mdrc/execution/runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    await interruptExecution(id, 'cancelled by operator').catch(() => undefined);
    const task = await cancelTask(id);
    return Response.json({ ok: true, data: task });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'cancel failed' },
      { status: 400 },
    );
  }
}
