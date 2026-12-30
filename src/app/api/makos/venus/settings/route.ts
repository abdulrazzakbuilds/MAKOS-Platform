// MAKOS venus/settings — Workspace RAG configuration (the knowledge-plane per-workspace
// embedding/chunk settings DNA). GET reads the live config; PUT updates it and
// (optionally) re-chunks the entire ready corpus so chunks always reflect the
// active strategy — the "re-embed on settings change" behaviour.
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { rechunkDocument } from '@/lib/makos/venus/ingestion';
import { audit } from '@/lib/makos/core/security';

interface VenusSettingsView {
  chunkStrategy: string;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  reranking: boolean;
  embeddingModel: string;
  vectorStoreProvider: string;
  readyDocuments: number;
}

async function readSettings(workspaceId: string): Promise<VenusSettingsView> {
  const [ws, ready] = await Promise.all([
    db.workspace.findUnique({ where: { id: workspaceId } }),
    db.document.count({ where: { workspaceId, status: 'ready' } }),
  ]);
  if (!ws) throw new Error('Workspace not found.');
  return {
    chunkStrategy: ws.chunkStrategy,
    chunkSize: ws.chunkSize,
    chunkOverlap: ws.chunkOverlap,
    topK: ws.topK,
    // The workspace stores the reranking mode as a string ('none' = off);
    // the API surface exposes it as a boolean flag.
    reranking: ws.reranking !== 'none' && ws.reranking !== 'off' && ws.reranking !== 'false',
    embeddingModel: ws.embeddingModel,
    vectorStoreProvider: ws.vectorStoreProvider,
    readyDocuments: ready,
  };
}

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => readSettings(ctx.workspaceId));
}

export async function PUT(req: NextRequest) {
  const body = await readJson<{
    chunkStrategy?: string;
    chunkSize?: number;
    chunkOverlap?: number;
    topK?: number;
    reranking?: boolean;
    rechunk?: boolean;
  }>(req);

  return withMakos(req, async (ctx) => {
    const strategy =
      body.chunkStrategy === 'semantic' || body.chunkStrategy === 'character' || body.chunkStrategy === 'token'
        ? body.chunkStrategy
        : undefined;
    const chunkSize =
      typeof body.chunkSize === 'number' ? Math.round(Math.min(Math.max(body.chunkSize, 200), 1000)) : undefined;
    const chunkOverlap =
      typeof body.chunkOverlap === 'number' ? Math.round(Math.min(Math.max(body.chunkOverlap, 0), 500)) : undefined;
    const topK =
      typeof body.topK === 'number' ? Math.round(Math.min(Math.max(body.topK, 1), 20)) : undefined;

    await db.workspace.update({
      where: { id: ctx.workspaceId },
      data: {
        ...(strategy ? { chunkStrategy: strategy } : {}),
        ...(chunkSize !== undefined ? { chunkSize } : {}),
        ...(chunkOverlap !== undefined ? { chunkOverlap } : {}),
        ...(topK !== undefined ? { topK } : {}),
        ...(typeof body.reranking === 'boolean'
          ? { reranking: body.reranking ? 'cross-encoder' : 'none' }
          : {}),
      },
    });

    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'venus',
      action: 'settings.update',
      resourceType: 'workspace',
      resourceId: ctx.workspaceId,
      status: 'ok',
      details: { strategy, chunkSize, chunkOverlap, topK, reranking: body.reranking },
    });

    // Batch re-chunk: swap every ready document onto the new settings.
    let rechunked: Array<{ title: string; oldChunkCount: number; newChunkCount: number }> = [];
    let failed = 0;
    if (body.rechunk) {
      const docs = await db.document.findMany({
        where: { workspaceId: ctx.workspaceId, status: 'ready' },
        select: { id: true, title: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const doc of docs) {
        try {
          const r = await rechunkDocument(ctx.workspaceId, doc.id);
          rechunked.push({ title: r.title, oldChunkCount: r.oldChunkCount, newChunkCount: r.newChunkCount });
        } catch {
          failed += 1;
        }
      }
      await audit({
        workspaceId: ctx.workspaceId,
        plane: 'venus',
        action: 'settings.rechunk-corpus',
        resourceType: 'workspace',
        resourceId: ctx.workspaceId,
        status: failed > 0 ? 'error' : 'ok',
        details: { documents: rechunked.length, failed },
      });
    }

    return { ...(await readSettings(ctx.workspaceId)), rechunked, rechunkFailed: failed };
  });
}

export const dynamic = 'force-dynamic';
