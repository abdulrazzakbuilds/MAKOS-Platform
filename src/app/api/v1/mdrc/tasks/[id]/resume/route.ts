/** MDRC resume — POST resumes an interrupted execution from its checkpoint
 *  (idempotent steps are skipped — no duplicate side effects). */
import { resumeTaskPipeline } from '@/lib/makos/mdrc/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 180;

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const result = await resumeTaskPipeline(id);
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'resume failed' },
      { status: 400 },
    );
  }
}
