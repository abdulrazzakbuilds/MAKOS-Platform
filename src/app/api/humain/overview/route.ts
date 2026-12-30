/**
 * HUMAIN API — GET /api/humain/overview → the agent console snapshot:
 * full tool belt, memory/skill/session counts.
 */
import { toolCatalogInfo } from '@/lib/humain/tools';
import { memoryStats } from '@/lib/humain/memory';
import { skillStats } from '@/lib/humain/skills';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const [tools, memory, skills, sessions] = await Promise.all([
      Promise.resolve(toolCatalogInfo()),
      memoryStats().catch(() => ({ memories: 0, userNotes: 0 })),
      skillStats().catch(() => ({ total: 0, active: 0, self: 0 })),
      db.humainSession.count().catch(() => 0),
    ]);
    return Response.json({
      tools,
      memories: memory.memories,
      userNotes: memory.userNotes,
      skills: skills.active,
      sessions,
    });
  } catch (err) {
    console.error('[humain:overview] failed:', err instanceof Error ? err.message : err);
    return Response.json({ tools: [], memories: 0, userNotes: 0, skills: 0, sessions: 0 });
  }
}
