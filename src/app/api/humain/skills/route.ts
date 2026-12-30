/**
 * HUMAIN API — GET /api/humain/skills → skill inventory with lifecycle status
 */
import { listAllSkills } from '@/lib/humain/skills';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const skills = await listAllSkills();
    return Response.json({ skills });
  } catch (err) {
    console.error('[humain:skills] list failed:', err instanceof Error ? err.message : err);
    return Response.json({ skills: [] }, { status: 200 });
  }
}
