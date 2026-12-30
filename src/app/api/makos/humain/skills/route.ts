/**
 * MAKOS API - GET /api/makos/humain/skills
 * The master agent's procedural memory (self-improving skills registry).
 */
import { listSkills } from '@/lib/makos/humain/memory';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    return Response.json(await listSkills());
  } catch (err) {
    console.error('[makos:humain:skills] list failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Skill registry unavailable' }, { status: 500 });
  }
}
