/**
 * MAKOS API — /api/makos/viz/dashboards
 * GET    → DashboardDef[] (cap 20, charts hydrated)
 * POST   body: { name, description?, tiles: [{chartId,x,y,w,h}], filters? } → DashboardDef
 * DELETE ?id= → { ok }
 */
import type { DashboardTile, VizFilter } from '@/types/makos';
import { deleteDashboard, listDashboards, saveDashboard } from '@/lib/makos/viz/dashboards';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const dashboards = await listDashboards(20);
    return Response.json(dashboards);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list dashboards' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      description?: string;
      tiles?: DashboardTile[];
      filters?: VizFilter[];
      agentId?: string;
    };
    if (!body || typeof body.name !== 'string' || !body.name.trim()) {
      return Response.json({ error: 'Dashboard needs a "name".' }, { status: 400 });
    }
    if (!Array.isArray(body.tiles) || body.tiles.length === 0) {
      return Response.json({ error: 'Dashboard needs "tiles": [{chartId,x,y,w,h}].' }, { status: 400 });
    }
    const dashboard = await saveDashboard({
      name: body.name,
      description: body.description ?? '',
      tiles: body.tiles,
      filters: body.filters ?? [],
      agentId: body.agentId ?? 'analyst',
    });
    return Response.json(dashboard);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to save dashboard' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) return Response.json({ error: 'Missing ?id=' }, { status: 400 });
    const ok = await deleteDashboard(id);
    if (!ok) return Response.json({ error: `Dashboard "${id}" not found.` }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to delete dashboard' },
      { status: 500 }
    );
  }
}
