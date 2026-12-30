/**
 * HUMAIN API - GET /api/humain/sessions → session list
 */
import { listSessionSummaries } from '@/lib/humain/sessions';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const sessions = await listSessionSummaries();
    return Response.json({ sessions });
  } catch (err) {
    console.error('[humain:sessions] list failed:', err instanceof Error ? err.message : err);
    return Response.json({ sessions: [] }, { status: 200 });
  }
}
