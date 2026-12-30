/**
 * MAKOS API - /api/makos/viz/charts/[id]
 * GET    → VizChart (single, hydrated with its artifact)
 * DELETE → { ok }
 */
import { deleteChart, getChart } from '@/lib/makos/viz/dashboards';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const chart = await getChart(id);
    if (!chart) return Response.json({ error: `Chart "${id}" not found.` }, { status: 404 });
    return Response.json(chart);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to load chart' },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ok = await deleteChart(id);
    if (!ok) return Response.json({ error: `Chart "${id}" not found.` }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to delete chart' },
      { status: 500 }
    );
  }
}
