// MAKOS workflows/[id]/clone — the data-plane workflow-template DNA: duplicating an
// existing DAG is the fastest path to a new automation. Clones carry the same
// graph (nodes, edges, params) at version 1, marked draft, with run history
// left behind on the original.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    const source = await db.workflow.findUnique({ where: { id } });
    if (!source) throw new Error('Workflow not found.');

    // Collision-safe naming: "Name (copy)", "Name (copy 2)", …
    const existing = await db.workflow.findMany({
      where: { name: { startsWith: `${source.name} (copy` } },
      select: { name: true },
    });
    let name = `${source.name} (copy)`;
    if (existing.some((w) => w.name === name)) {
      let n = 2;
      while (existing.some((w) => w.name === `${source.name} (copy ${n})`)) n += 1;
      name = `${source.name} (copy ${n})`;
    }

    const clone = await db.workflow.create({
      data: {
        name,
        description: source.description,
        dagJson: source.dagJson,
        status: 'draft',
        version: 1,
        workspaceId: source.workspaceId,
      },
    });

    return {
      id: clone.id,
      name: clone.name,
      version: clone.version,
      clonedFrom: source.id,
    };
  });
}

export const dynamic = 'force-dynamic';
