/**
 * MAKOS API - /api/makos/viz/dashboards/[id]
 * GET    → DashboardDef (single, charts hydrated)
 * DELETE → { ok }
 */
import { deleteDashboard, getDashboard } from '@/lib/makos/viz/dashboards';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const dashboard = await getDashboard(id);
    if (!dashboard) {
      return Response.json({ error: `Dashboard "${id}" not found.` }, { status: 404 });
    }
    return Response.json(dashboard);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to load dashboard' },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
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
