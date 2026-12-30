// MAKOS admin/memories — Cross-plane hippocampus visualizer.
// Lists MemoryEntry records (the unified memory of every plane), supports
// filtering by plane / entryType / importance, and surfaces a count of
// memories per plane for a per-plane "memory pressure" sparkline.
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';

interface ListQuery {
  plane?: string;
  entryType?: string;
  threadId?: string;
  minImportance?: number;
  limit?: number;
  offset?: number;
  query?: string;
}

function parseListQuery(req: NextRequest): ListQuery {
  const sp = req.nextUrl.searchParams;
  return {
    plane: sp.get('plane') ?? undefined,
    entryType: sp.get('entryType') ?? undefined,
    threadId: sp.get('threadId') ?? undefined,
    minImportance: sp.get('minImportance') ? Number(sp.get('minImportance')) : undefined,
    limit: sp.get('limit') ? Number(sp.get('limit')) : undefined,
    offset: sp.get('offset') ? Number(sp.get('offset')) : undefined,
    query: sp.get('query') ?? undefined,
  };
}

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const q = parseListQuery(req);
    const limit = Math.max(1, Math.min(200, q.limit ?? 60));
    const offset = Math.max(0, q.offset ?? 0);

    const where: Record<string, unknown> = { workspaceId: ctx.workspaceId };
    if (q.plane && q.plane !== 'all') where.plane = q.plane;
    if (q.entryType && q.entryType !== 'all') where.entryType = q.entryType;
    if (q.threadId) where.threadId = q.threadId;
    if (typeof q.minImportance === 'number' && !Number.isNaN(q.minImportance)) {
      where.importance = { gte: q.minImportance };
    }
    if (q.query) {
      where.content = { contains: q.query };
    }

    const [rows, total, byPlane, byType] = await Promise.all([
      db.memoryEntry.findMany({
        where,
        orderBy: [{ importance: 'desc' }, { createdAt: 'desc' }],
        skip: offset,
        take: limit,
        select: {
          id: true,
          threadId: true,
          workspaceId: true,
          plane: true,
          entryType: true,
          content: true,
          importance: true,
          metadata: true,
          createdAt: true,
        },
      }),
      db.memoryEntry.count({ where }),
      db.memoryEntry.groupBy({
        by: ['plane'],
        where: { workspaceId: ctx.workspaceId },
        _count: { _all: true },
      }),
      db.memoryEntry.groupBy({
        by: ['entryType'],
        where: { workspaceId: ctx.workspaceId },
        _count: { _all: true },
      }),
    ]);

    return {
      memories: rows.map((r) => ({
        id: r.id,
        threadId: r.threadId,
        plane: r.plane,
        entryType: r.entryType,
        content: r.content.slice(0, 800),
        contentLength: r.content.length,
        importance: r.importance,
        metadata: safeParse(r.metadata),
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      offset,
      limit,
      byPlane: byPlane.map((b) => ({ plane: b.plane, count: b._count._all })),
      byType: byType.map((b) => ({ entryType: b.entryType, count: b._count._all })),
    };
  });
}

function safeParse(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}

export const dynamic = 'force-dynamic';
