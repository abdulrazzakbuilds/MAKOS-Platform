/**
 * Organization Core API — provider catalog (guided onboarding).
 * GET → adapter metadata: kinds, fields, brand colors, families
 */
import { PROVIDER_CATALOG } from '@/lib/makos/org/providers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  return Response.json({ ok: true, data: PROVIDER_CATALOG });
}
