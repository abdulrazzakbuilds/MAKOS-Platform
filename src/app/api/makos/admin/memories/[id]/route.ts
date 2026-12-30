// MAKOS admin/memories/[id] — Patch (importance boost) + delete.
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';

interface PatchBody {
  /** New importance (0..1). */
  importance?: number;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const body = await readJson<PatchBody>(req);
    const existing = await db.memoryEntry.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) throw new Error('Memory not found.');
    if (typeof body.importance !== 'number') throw new Error('importance is required');
    const importance = Math.max(0, Math.min(1, body.importance));
    const updated = await db.memoryEntry.update({
      where: { id },
      data: { importance },
    });
    await audit({
      plane: 'core',
      action: 'memory.boost',
      resourceType: 'MemoryEntry',
      resourceId: id,
      status: 'ok',
      details: {
        prev: existing.importance,
        next: importance,
        plane: existing.plane,
        entryType: existing.entryType,
      },
    });
    return { id: updated.id, importance: updated.importance };
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const existing = await db.memoryEntry.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) throw new Error('Memory not found.');
    await db.memoryEntry.delete({ where: { id } });
    await audit({
      plane: 'core',
      action: 'memory.delete',
      resourceType: 'MemoryEntry',
      resourceId: id,
      status: 'ok',
      details: {
        plane: existing.plane,
        entryType: existing.entryType,
      },
    });
    return { deleted: id };
  });
}

export const dynamic = 'force-dynamic';
