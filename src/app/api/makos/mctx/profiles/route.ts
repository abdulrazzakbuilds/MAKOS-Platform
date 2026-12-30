/**
 * MAKOS MCTX API - GET /api/makos/mctx/profiles
 * The context profile registry (recipes: coding, general_qa, architecture…).
 */
import { listProfiles } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  return Response.json({ ok: true, data: { profiles: listProfiles() } });
}
