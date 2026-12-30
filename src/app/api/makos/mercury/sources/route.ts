// MAKOS mercury/sources — Data source registry (the data-plane datasource port).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { mercuryEngine } from '@/lib/makos/mercury/engine';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    // Full registry — the data plane's sources (Meridian ledgers, company
    // universe) plus any workspace-local uploads. One unified catalog.
    const sources = await db.dataSource.findMany({ orderBy: { createdAt: 'asc' } });
    const enriched = await Promise.all(
      sources.map(async (s) => {
        try {
          const schema = await mercuryEngine.schemaInspect(s.id);
          return {
            id: s.id,
            name: s.name,
            type: s.type,
            status: s.status,
            description: s.description,
            lastConnectedAt: s.lastConnectedAt?.toISOString() ?? null,
            dialect: schema.dialect,
            tables: schema.tables.map((t) => ({
              name: t.name,
              rowCount: t.rowCount,
              columns: t.columns.map((c) => ({ name: c.name, type: c.type, isPrimaryKey: c.isPrimaryKey })),
            })),
            pool: mercuryEngine.poolStatus(),
          };
        } catch (err) {
          return {
            id: s.id,
            name: s.name,
            type: s.type,
            status: 'error',
            description: s.description,
            lastConnectedAt: s.lastConnectedAt?.toISOString() ?? null,
            dialect: s.type,
            tables: [],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      })
    );
    return enriched;
  });
}

export async function POST(req: NextRequest) {
  const contentType = req.headers.get('content-type') ?? '';
  const boot = await import('@/lib/makos/bootstrap').then((m) => m.ensureBooted());

  // ── CSV/JSON file upload lane ──
  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'No file provided.' }, { status: 400 });
    }
    const text = await file.text();
    const ext = (file.name.split('.').pop() ?? '').toLowerCase();
    if (ext !== 'csv' && ext !== 'json') {
      return NextResponse.json(
        { ok: false, error: 'Only .csv and .json files can be registered as data sources.' },
        { status: 400 }
      );
    }
    const result = await mercuryEngine.connect({
      workspaceId: boot.workspaceId,
      name: file.name,
      type: ext as 'csv' | 'json',
      config: { type: ext as 'csv' | 'json', content: text, tableName: file.name.replace(/\.[^.]+$/, '') },
      description: `Uploaded ${ext.toUpperCase()} file · ${Math.round(text.length / 1024)}KB`,
    });
    return NextResponse.json({ ok: true, data: result });
  }

  // ── JSON lane ──
  const body = await readJson<{
    name?: string;
    type?: 'sqlite' | 'csv' | 'json';
    path?: string;
    content?: string;
    tableName?: string;
    description?: string;
  }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.name || !body.type) throw new Error('Provide name and type.');
    const config =
      body.type === 'sqlite'
        ? { type: 'sqlite' as const, path: body.path }
        : { type: body.type, content: body.content ?? '', tableName: body.tableName ?? body.name };
    return mercuryEngine.connect({
      workspaceId: ctx.workspaceId,
      name: body.name,
      type: body.type,
      config,
      description: body.description,
    });
  });
}

export const dynamic = 'force-dynamic';
