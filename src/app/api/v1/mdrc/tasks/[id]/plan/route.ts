/** MDRC plan — POST compiles the goal into a validated task DAG (no execution). */
import { planTask } from '@/lib/makos/mdrc/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const plan = await planTask(id);
    return Response.json({ ok: true, data: plan });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'planning failed' },
      { status: 400 },
    );
  }
}
