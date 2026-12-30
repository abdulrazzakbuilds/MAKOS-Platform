// MAKOS mercury/analyze — Natural-language analytics (the the data-plane flagship).
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { mercuryEngine } from '@/lib/makos/mercury/engine';

export async function POST(req: NextRequest) {
  const body = await readJson<{ sourceId?: string; question?: string; threadId?: string }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.sourceId || !body.question?.trim()) throw new Error('Provide sourceId and question.');
    const analysis = await mercuryEngine.analyze({
      sourceId: body.sourceId,
      question: body.question,
      threadId: body.threadId,
      workspaceId: ctx.workspaceId,
    });
    return {
      question: analysis.question,
      sql: analysis.sql,
      narrative: analysis.narrative,
      chart: analysis.chart ?? null,
      columns: analysis.result.columns,
      rows: analysis.result.rows.slice(0, 200),
      rowCount: analysis.result.rowCount,
      durationMs: analysis.result.durationMs,
      artifacts: analysis.artifacts.map((a) => ({
        title: a.title,
        type: a.type,
        format: a.format,
        content: a.content.slice(0, 8000),
      })),
    };
  });
}

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
