// MAKOS workflows - AWEL workflow CRUD (the data-plane awel port).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { validateGraph } from '@/lib/makos/mercury/awel';

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const workflows = await db.workflow.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: { runs: { orderBy: { startedAt: 'desc' }, take: 3 } },
    });
    return workflows.map((w) => ({
      id: w.id,
      name: w.name,
      description: w.description,
      status: w.status,
      version: w.version,
      dag: JSON.parse(w.dagJson),
      schedule: w.scheduleJson ? JSON.parse(w.scheduleJson) : null,
      nextRunAt: w.nextRunAt?.toISOString() ?? null,
      lastRunAt: w.lastRunAt?.toISOString() ?? null,
      lastRunStatus: w.lastRunStatus,
      updatedAt: w.updatedAt.toISOString(),
      recentRuns: w.runs.map((r) => ({
        id: r.id,
        status: r.status,
        startedAt: r.startedAt.toISOString(),
        durationMs: r.durationMs,
        error: r.error,
      })),
    }));
  });
}

export async function POST(req: NextRequest) {
  const body = await readJson<{
    name?: string;
    description?: string;
    dag?: { nodes: Array<{ id: string; kind: string; label: string; params?: Record<string, unknown>; x?: number; y?: number }>; edges: Array<{ from: string; to: string; label?: string }> };
  }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.name || !body.dag) throw new Error('Provide name and dag.');
    const normalized = {
      nodes: body.dag.nodes.map((n) => ({
        id: n.id,
        kind: n.kind as never,
        label: n.label,
        params: n.params ?? {},
        x: n.x ?? 0,
        y: n.y ?? 0,
      })),
      edges: body.dag.edges,
    };
    const validation = validateGraph(normalized);
    if (!validation.ok) throw new Error(`Invalid DAG: ${validation.error}`);
    const workflow = await db.workflow.create({
      data: {
        workspaceId: ctx.workspaceId,
        name: body.name,
        description: body.description ?? '',
        dagJson: JSON.stringify(normalized),
        status: 'active',
      },
    });
    return { id: workflow.id, name: workflow.name };
  });
}

export const dynamic = 'force-dynamic';
