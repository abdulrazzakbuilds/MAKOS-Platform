/**
 * MAKOS API — GET /api/makos/fleet
 * The enterprise AI fleet console payload: 50 tenants + KPIs + sector list.
 */
import { getFleetOverview } from '@/lib/makos/humain/fleet';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const overview = await getFleetOverview();
    return Response.json(overview);
  } catch (err) {
    console.error('[makos:fleet] overview failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Fleet telemetry unavailable' }, { status: 500 });
  }
}
