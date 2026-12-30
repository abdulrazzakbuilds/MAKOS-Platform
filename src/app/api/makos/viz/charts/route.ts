/**
 * MAKOS API - /api/makos/viz/charts
 * GET    → VizChart[] (cap 50)
 * POST   body: VizRequest (+ optional name) or { request: VizRequest, name } → VizChart
 * DELETE ?id= → { ok }
 */
import type { VizRequest } from '@/types/makos';
import { deleteChart, listCharts, saveChart } from '@/lib/makos/viz/dashboards';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const charts = await listCharts(50);
    return Response.json(charts);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list charts' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<VizRequest> & {
      request?: VizRequest;
      name?: string;
    };
    const inner = body?.request;
    const vizRequest: VizRequest = (inner ?? body) as VizRequest;
    if (typeof body?.name === 'string' && body.name.trim()) vizRequest.name = body.name.trim();
    if (!vizRequest || typeof vizRequest.chartType !== 'string') {
      return Response.json({ error: 'Body must be a VizRequest (or { request: VizRequest }).' }, { status: 400 });
    }
    const chart = await saveChart(vizRequest);
    return Response.json(chart);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to save chart' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) return Response.json({ error: 'Missing ?id=' }, { status: 400 });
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
