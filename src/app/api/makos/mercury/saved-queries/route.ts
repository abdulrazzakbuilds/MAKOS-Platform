// MAKOS mercury/saved-queries - the data-plane saved-queries DNA: persist ad-hoc SQL
// across sessions so Mercury analysts can pin, tag, recall, and audit their
// analytical recipes. The bridge between ephemeral `query` runs and the
// AWEL Workflow DAG (which can lift a saved query into a `sql` operator node).
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';
import { guardSql } from '@/lib/makos/mercury/sql-guard';

interface SavedQueryBody {
  name?: string;
  description?: string;
  sqlText?: string;
  tags?: string[];
  pinned?: boolean;
  dataSourceId?: string | null;
  paramSchema?: unknown[];
}

function parseTags(json: string): string[] {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr.filter((s) => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

function parseParamSchema(json: string): unknown[] {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const rows = await db.savedQuery.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
    });
    return {
      queries: rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        sqlText: r.sqlText,
        tags: parseTags(r.tags),
        pinned: r.pinned,
        runCount: r.runCount,
        lastRunAt: r.lastRunAt?.toISOString() ?? null,
        dataSourceId: r.dataSourceId,
        paramSchema: parseParamSchema(r.paramSchema),
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
    };
  });
}

export async function POST(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const body = await readJson<SavedQueryBody>(req);
    const name = (body.name ?? '').trim();
    if (!name) throw new Error('name is required');
    if (name.length > 100) throw new Error('name must be ≤ 100 chars');
    const sql = (body.sqlText ?? '').trim();
    if (!sql) throw new Error('sqlText is required');
    const guard = guardSql(sql);
    if (!guard.allowed) throw new Error(`SQL rejected: ${guard.reason}`);

    const tags = Array.isArray(body.tags)
      ? body.tags.filter((t) => typeof t === 'string' && t.length <= 32).slice(0, 12)
      : [];
    const description = (body.description ?? '').slice(0, 600);

    const created = await db.savedQuery.create({
      data: {
        workspaceId: ctx.workspaceId,
        dataSourceId: body.dataSourceId ?? ctx.datasourceId ?? null,
        name,
        description,
        sqlText: sql,
        tags: JSON.stringify(tags),
        pinned: !!body.pinned,
        paramSchema: JSON.stringify(
          Array.isArray(body.paramSchema) ? body.paramSchema : []
        ),
      },
    });
    await audit({
      plane: 'mercury',
      action: 'saved_query.create',
      resourceType: 'SavedQuery',
      resourceId: created.id,
      status: 'ok',
      details: { name, tags, pinned: !!body.pinned },
    });

    return {
      id: created.id,
      name: created.name,
      description: created.description,
      sqlText: created.sqlText,
      tags,
      pinned: created.pinned,
      runCount: 0,
      lastRunAt: null,
      dataSourceId: created.dataSourceId,
      paramSchema: parseParamSchema(created.paramSchema),
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  });
}

export const dynamic = 'force-dynamic';
