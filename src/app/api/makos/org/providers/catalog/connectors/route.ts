/**
 * Organization Core API — the full connector catalog (v0.17).
 * GET → 30 providers: 7 live drivers + Connector Pack + roadmap,
 *       the catalog the setup wizard and the organization panel show.
 */
import { CONNECTOR_CATALOG } from '@/lib/makos/org/providers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  return Response.json({ ok: true, data: CONNECTOR_CATALOG });
}
