/**
 * MAKOS AI HQ API - GET /api/makos/hq → the full company overview
 * (stats, employees, tasks, runs, activity, goals, connections, catalog).
 */
import { hqOverview } from '@/lib/makos/hq/queries';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const overview = await hqOverview();
    return Response.json({ ok: true, data: overview });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'HQ overview failed' },
      { status: 500 }
    );
  }
}
