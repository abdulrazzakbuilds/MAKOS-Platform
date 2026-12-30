/**
 * MAKOS AI HQ API - the org-wide activity trail.
 */
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const activity = await db.hqActivity.findMany({ orderBy: { createdAt: 'desc' }, take: 60 });
  return Response.json({ ok: true, data: activity });
}
