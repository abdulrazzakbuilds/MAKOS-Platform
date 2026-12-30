/**
 * MAKOS API — GET /api/makos/agents/runs?agentId= → recent AgentRun[] with steps + artifacts
 */
import { db } from '@/lib/db';
import type { AgentRunStep, Artifact } from '@/types/makos';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export interface AgentRunView {
  id: string;
  agentId: string;
  sessionId: string;
  message: string;
  answer: string;
  status: string;
  artifacts: Artifact[];
  steps: AgentRunStep[];
  durationMs: number;
  createdAt: string;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const agentId = url.searchParams.get('agentId');

    const runs = await db.agentRun.findMany({
      where: agentId === 'analyst' || agentId === 'scientist' ? { agentId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { steps: { orderBy: { idx: 'asc' } } },
    });

    const view: AgentRunView[] = runs.map((run) => ({
      id: run.id,
      runId: run.id,
      agentId: run.agentId,
      sessionId: run.sessionId,
      message: run.message,
      answer: run.answer,
      status: run.status,
      artifacts: JSON.parse(run.artifactsJson || '[]') as Artifact[],
      steps: run.steps.map((s) => ({
        id: s.id,
        index: s.idx,
        tool: s.tool,
        input: s.input,
        output: s.output,
        durationMs: s.durationMs,
        status: s.status === 'error' ? 'error' : 'ok',
      })),
      durationMs: run.durationMs,
      createdAt: run.createdAt.toISOString(),
    }));

    return Response.json(view);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list agent runs' },
      { status: 500 }
    );
  }
}
