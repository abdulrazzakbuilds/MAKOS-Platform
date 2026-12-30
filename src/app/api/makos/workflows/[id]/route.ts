// MAKOS workflows/[id] — Get / update / delete a workflow + its runs.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    const workflow = await db.workflow.findUnique({
      where: { id },
      include: { runs: { orderBy: { startedAt: 'desc' }, take: 10 } },
    });
    if (!workflow) throw new Error('Workflow not found.');
    return {
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      status: workflow.status,
      dag: JSON.parse(workflow.dagJson),
      runs: workflow.runs.map((r) => ({
        id: r.id,
        status: r.status,
        durationMs: r.durationMs,
        error: r.error,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt?.toISOString() ?? null,
        state: JSON.parse(r.stateJson || '{}'),
        stepsLog: JSON.parse(r.stepsLog || '[]'),
      })),
    };
  });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson<{
    name?: string;
    description?: string;
    dag?: Record<string, unknown>;
    status?: string;
  }>(req);
  return withMakos(req, async () => {
    const current = await db.workflow.findUnique({ where: { id } });
    if (!current) throw new Error('Workflow not found.');
    const workflow = await db.workflow.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.dag ? { dagJson: JSON.stringify(body.dag), version: current.version + 1 } : {}),
        ...(body.status ? { status: body.status } : {}),
      },
    });
    return { id: workflow.id, version: workflow.version };
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    await db.workflow.delete({ where: { id } });
    return { deleted: id };
  });
}

export const dynamic = 'force-dynamic';
