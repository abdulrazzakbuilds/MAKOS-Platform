// MAKOS venus/documents/[id]/rechunk - Re-chunk a document with the workspace's
// CURRENT RAG settings (the knowledge-plane "re-embed on settings change" DNA).
// Reconstructs the source text from stored chunks, re-runs the chunk → embed
// pipeline atomically, and reports old→new chunk counts.
import { NextRequest } from 'next/server';
import { withMakos } from '@/lib/makos/api-helpers';
import { venusEngine } from '@/lib/makos/venus/engine';
import { audit } from '@/lib/makos/core/security';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const result = await venusEngine.rechunk(ctx.workspaceId, id);
    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'venus',
      action: 'document.rechunk',
      resourceType: 'document',
      resourceId: id,
      status: 'ok',
      details: {
        oldChunkCount: result.oldChunkCount,
        newChunkCount: result.newChunkCount,
        strategy: result.strategy,
        chunkSize: result.chunkSize,
      },
    });
    return result;
  });
}

export const dynamic = 'force-dynamic';
