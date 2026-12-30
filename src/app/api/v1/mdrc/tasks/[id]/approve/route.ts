/** MDRC approve - POST records operator approval (gate for high-autonomy work). */
import { approveTask } from '@/lib/makos/mdrc/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const task = await approveTask(id);
    return Response.json({ ok: true, data: task });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'approval failed' },
      { status: 400 },
    );
  }
}
