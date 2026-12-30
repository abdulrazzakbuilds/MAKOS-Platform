/**
 * MAKOS API — GET /api/makos/agents/pipelines → recent PipelineRuns (contract list)
 * GET /api/makos/agents/pipelines?id= → a single PipelineRunDef
 */
import { db } from '@/lib/db';
import type { Artifact, PipelineRunDef, PipelineStage } from '@/types/makos';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function toView(run: {
  id: string;
  goal: string;
  dataset: string;
  status: string;
  stagesJson: string;
  artifactsJson: string;
  report: string | null;
  durationMs: number | null;
  createdAt: Date;
}): PipelineRunDef {
  return {
    id: run.id,
    goal: run.goal,
    dataset: run.dataset,
    status: run.status === 'error' ? 'error' : run.status === 'done' ? 'done' : 'running',
    stages: JSON.parse(run.stagesJson || '[]') as PipelineStage[],
    artifacts: JSON.parse(run.artifactsJson || '[]') as Artifact[],
    report: run.report ?? undefined,
    durationMs: run.durationMs ?? undefined,
    createdAt: run.createdAt.toISOString(),
  };
}

export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (id) {
      const run = await db.pipelineRun.findUnique({ where: { id } });
      if (!run) return Response.json({ error: 'Pipeline run not found' }, { status: 404 });
      return Response.json(toView(run));
    }
    const runs = await db.pipelineRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return Response.json(runs.map(toView));
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list pipeline runs' },
      { status: 500 }
    );
  }
}
