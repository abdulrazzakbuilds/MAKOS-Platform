// MAKOS chat/threads — Thread list + creation (the orchestration-plane chats port).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const threads = await db.thread.findMany({
      where: { workspaceId: ctx.workspaceId, isArchived: false },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: {
        _count: { select: { messages: true } },
        assistant: { select: { id: true, name: true, icon: true } },
      },
    });
    // Plane-origin breakdown per thread (for the rail's plane dots) — one
    // grouped aggregate instead of N+1 per-thread queries.
    const breakdown = await db.message.groupBy({
      by: ['threadId', 'planeOrigin'],
      where: { thread: { workspaceId: ctx.workspaceId, isArchived: false } },
      _count: { _all: true },
    });
    const planesByThread = new Map<string, string[]>();
    const mixByThread = new Map<string, Array<{ plane: string; count: number }>>();
    for (const row of breakdown) {
      // groupBy keeps nullability of nullable columns — both keys are
      // non-null in practice (filtered through the thread relation).
      const planeOrigin = row.planeOrigin;
      const threadId = row.threadId;
      if (!planeOrigin || !threadId) continue;
      const list = planesByThread.get(threadId) ?? [];
      list.push(planeOrigin);
      planesByThread.set(threadId, list);
      const mix = mixByThread.get(threadId) ?? [];
      const existing = mix.find((m) => m.plane === planeOrigin);
      if (existing) existing.count += row._count._all;
      else mix.push({ plane: planeOrigin, count: row._count._all });
      mixByThread.set(threadId, mix);
    }
    return threads.map((t) => ({
      id: t.id,
      title: t.title,
      summary: t.summary.slice(0, 200),
      messageCount: t._count.messages,
      updatedAt: t.updatedAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
      planes: [...new Set(planesByThread.get(t.id) ?? [])],
      planeMix: (mixByThread.get(t.id) ?? []).sort((a, b) => b.count - a.count),
      assistant: t.assistant ? { id: t.assistant.id, name: t.assistant.name, icon: t.assistant.icon } : null,
    }));
  });
}

export async function POST(req: NextRequest) {
  const body = await readJson<{ title?: string }>(req);
  return withMakos(req, async (ctx) => {
    const thread = await db.thread.create({
      data: {
        workspaceId: ctx.workspaceId,
        title: body.title?.slice(0, 80) || 'New Conversation',
      },
    });
    return { id: thread.id, title: thread.title, createdAt: thread.createdAt.toISOString() };
  });
}

export const dynamic = 'force-dynamic';
