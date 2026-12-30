/**
 * HUMAIN API - GET /api/humain/memory → curated memory + operator profile
 */
import { listMemories } from '@/lib/humain/memory';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const [memories, user] = await Promise.all([listMemories('memory'), listMemories('user')]);
    return Response.json({ memories, user });
  } catch (err) {
    console.error('[humain:memory] list failed:', err instanceof Error ? err.message : err);
    return Response.json({ memories: [], user: [] }, { status: 200 });
  }
}
