// MAKOS chat/threads/[id] — Thread messages + delete + rename.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    const thread = await db.thread.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          take: 200,
          include: { artifacts: { select: { id: true, type: true, title: true, plane: true, format: true } } },
        },
      },
    });
    if (!thread) throw new Error('Thread not found.');
    return {
      id: thread.id,
      title: thread.title,
      summary: thread.summary,
      updatedAt: thread.updatedAt.toISOString(),
      messages: thread.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        planeOrigin: m.planeOrigin,
        plan: safeParse(m.planJson),
        citations: safeParse(m.citations),
        followUps: safeParse(m.followUps),
        artifacts: m.artifacts,
        latencyMs: m.latencyMs,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson<{ title?: string; archived?: boolean }>(req);
  return withMakos(req, async () => {
    const thread = await db.thread.update({
      where: { id },
      data: {
        ...(body.title !== undefined ? { title: body.title.slice(0, 80) } : {}),
        ...(body.archived !== undefined ? { isArchived: body.archived } : {}),
      },
    });
    return { id: thread.id, title: thread.title };
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    await db.thread.delete({ where: { id } });
    return { deleted: id };
  });
}

function safeParse(json: string | null): unknown {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export const dynamic = 'force-dynamic';
