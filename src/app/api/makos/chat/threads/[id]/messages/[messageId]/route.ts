// MAKOS chat/threads/[id]/messages/[messageId] — Single-message delete.
// Unlike truncate (which forks from a point), this removes exactly one
// message + its bound artifacts without touching sibling turns.
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> }
) {
  const { id, messageId } = await params;
  return withMakos(req, async (ctx) => {
    // Ensure the thread belongs to the workspace (security boundary).
    const thread = await db.thread.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
      select: { id: true },
    });
    if (!thread) throw new Error('Thread not found.');

    const message = await db.message.findFirst({
      where: { id: messageId, threadId: id },
      select: { id: true, role: true, planeOrigin: true },
    });
    if (!message) throw new Error('Message not found in this thread.');

    // Cascade: prune artifacts bound to this message first, then the message.
    await db.artifact.deleteMany({ where: { messageId } });
    await db.message.delete({ where: { id: messageId } });

    await db.thread.update({ where: { id }, data: { updatedAt: new Date() } });

    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'core',
      action: 'message.delete',
      resourceType: 'message',
      resourceId: messageId,
      status: 'ok',
      details: { threadId: id, role: message.role, planeOrigin: message.planeOrigin },
    });

    return { deleted: messageId };
  });
}

export const dynamic = 'force-dynamic';
