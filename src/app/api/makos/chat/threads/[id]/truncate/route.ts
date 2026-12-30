// MAKOS chat/threads/[id]/truncate — the orchestration-plane message-edit semantics.
// Editing a user message forks the timeline: every message from the edited
// one onward (its reply included) is removed so the corrected turn can be
// re-sent. Artifacts produced by removed messages are pruned with them.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson<{ messageId?: string; inclusive?: boolean }>(req);
  return withMakos(req, async () => {
    const { messageId, inclusive = true } = body;
    if (!messageId) throw new Error('messageId is required.');

    const messages = await db.message.findMany({
      where: { threadId: id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, role: true },
    });
    const index = messages.findIndex((m) => m.id === messageId);
    if (index === -1) throw new Error('Message not found in this thread.');

    const doomedIds = messages
      .slice(inclusive ? index : index + 1)
      .map((m) => m.id);

    if (doomedIds.length > 0) {
      await db.artifact.deleteMany({ where: { messageId: { in: doomedIds } } });
      await db.message.deleteMany({ where: { id: { in: doomedIds } } });
    }

    const remaining = await db.message.count({ where: { threadId: id } });
    await db.thread.update({ where: { id }, data: { updatedAt: new Date() } });

    return { truncated: doomedIds.length, remaining };
  });
}

export const dynamic = 'force-dynamic';
