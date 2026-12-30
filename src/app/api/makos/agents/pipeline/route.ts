/**
 * MAKOS API — POST /api/makos/agents/pipeline → PipelineRunDef (synchronous run)
 * GET /api/makos/agents/pipeline → recent 20 PipelineRuns
 */
import { runDataSciencePipeline, listPipelineRuns } from '@/lib/makos/agents/pipeline';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const dataset = typeof body.dataset === 'string' ? body.dataset.trim().toLowerCase() : '';
  const goal = typeof body.goal === 'string' ? body.goal.trim() : '';

  if (!dataset) {
    return Response.json({ error: 'Field "dataset" is required (e.g. "ds_sales")' }, { status: 400 });
  }

  try {
    const run = await runDataSciencePipeline(dataset, goal);
    return Response.json(run);
  } catch (err) {
    console.error('[makos:agents/pipeline] failed:', err);
    return Response.json(
      { error: err instanceof Error ? err.message : 'Pipeline run failed' },
      { status: 500 }
    );
  }
}

export async function GET() {
  try {
    const runs = await listPipelineRuns(20);
    return Response.json(runs);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list pipeline runs' },
      { status: 500 }
    );
  }
}
