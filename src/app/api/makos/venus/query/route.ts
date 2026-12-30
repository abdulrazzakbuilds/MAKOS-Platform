// MAKOS venus/query - RAG retrieval endpoint (hybrid search + citations).
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { venusEngine } from '@/lib/makos/venus/engine';
import { db } from '@/lib/db';

export async function POST(req: NextRequest) {
  const body = await readJson<{
    query?: string;
    topK?: number;
    chatMode?: 'chat' | 'query';
    threadId?: string;
  }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.query?.trim()) throw new Error('Provide a query.');
    if (body.chatMode === 'chat') {
      const result = await venusEngine.chat({
        workspaceSlug: ctx.workspaceSlug,
        workspaceId: ctx.workspaceId,
        message: body.query,
        chatMode: 'chat',
        threadId: body.threadId,
      });
      return result;
    }
    const result = await venusEngine.query({
      workspaceSlug: ctx.workspaceSlug,
      workspaceId: ctx.workspaceId,
      query: body.query,
      topN: body.topK,
      threadId: body.threadId,
    });
    const docCount = await db.document.count({ where: { workspaceId: ctx.workspaceId } });
    return {
      hits: result.hits.map((h) => ({
        documentTitle: h.documentTitle,
        ordinal: h.ordinal,
        score: Number(h.score.toFixed(4)),
        vectorScore: Number(h.vectorScore.toFixed(4)),
        keywordScore: Number(h.keywordScore.toFixed(4)),
        content: h.content.slice(0, 1000),
      })),
      strategy: result.strategy,
      durationMs: result.durationMs,
      contextWindow: result.contextWindow.slice(0, 4000),
      citations: result.citations,
      corpus: { documents: docCount },
    };
  });
}

export const dynamic = 'force-dynamic';
