// MAKOS artifacts - Cross-plane artifact gallery.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const url = new URL(req.url);
    const plane = url.searchParams.get('plane');
    const type = url.searchParams.get('type');
    const artifacts = await db.artifact.findMany({
      where: {
        workspaceId: ctx.workspaceId,
        ...(plane ? { plane } : {}),
        ...(type ? { type } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 60,
      include: { thread: { select: { title: true } } },
    });
    return artifacts.map((a) => ({
      id: a.id,
      plane: a.plane,
      type: a.type,
      title: a.title,
      format: a.format,
      content: a.content.length > 12000 ? a.content.slice(0, 12000) : a.content,
      spec: JSON.parse(a.specJson || '{}'),
      sizeBytes: a.sizeBytes,
      tags: JSON.parse(a.tags || '[]'),
      threadTitle: a.thread?.title ?? null,
      createdAt: a.createdAt.toISOString(),
    }));
  });
}

export const dynamic = 'force-dynamic';
