// MAKOS mercury/saved-queries/[id] — patch (rename/tags/pin) + delete.
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';
import { guardSql } from '@/lib/makos/mercury/sql-guard';

interface PatchBody {
  name?: string;
  description?: string;
  sqlText?: string;
  tags?: string[];
  pinned?: boolean;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const body = await readJson<PatchBody>(req);
    const existing = await db.savedQuery.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) throw new Error('Saved query not found.');

    const patch: Record<string, unknown> = {};
    if (typeof body.name === 'string') {
      const n = body.name.trim();
      if (!n) throw new Error('name must not be empty');
      if (n.length > 100) throw new Error('name must be ≤ 100 chars');
      patch.name = n;
    }
    if (typeof body.description === 'string') {
      patch.description = body.description.slice(0, 600);
    }
    if (typeof body.sqlText === 'string') {
      const sql = body.sqlText.trim();
      if (!sql) throw new Error('sqlText must not be empty');
      const guard = guardSql(sql);
      if (!guard.allowed) throw new Error(`SQL rejected: ${guard.reason}`);
      patch.sqlText = sql;
    }
    if (Array.isArray(body.tags)) {
      patch.tags = JSON.stringify(
        body.tags
          .filter((t) => typeof t === 'string' && t.length <= 32)
          .slice(0, 12)
      );
    }
    if (typeof body.pinned === 'boolean') {
      patch.pinned = body.pinned;
    }

    const updated = await db.savedQuery.update({
      where: { id },
      data: patch,
    });
    await audit({
      plane: 'mercury',
      action: 'saved_query.update',
      resourceType: 'SavedQuery',
      resourceId: id,
      status: 'ok',
      details: { fields: Object.keys(patch) },
    });

    return { id: updated.id, updated: Object.keys(patch) };
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const existing = await db.savedQuery.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) throw new Error('Saved query not found.');
    await db.savedQuery.delete({ where: { id } });
    await audit({
      plane: 'mercury',
      action: 'saved_query.delete',
      resourceType: 'SavedQuery',
      resourceId: id,
      status: 'ok',
      details: { name: existing.name },
    });
    return { deleted: id };
  });
}

export const dynamic = 'force-dynamic';
