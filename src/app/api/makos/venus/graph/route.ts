/**
 * MAKOS Super RAG API - /api/makos/venus/graph
 * GET          → graph stats (nodes, edges, relations).
 * GET ?query=  → one-hop expansion from semantically-matched seed docs.
 */
import { graphLane, graphStats } from '@/lib/makos/venus/graph';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get('query');
  if (query && query.trim()) {
    const lane = await graphLane(query, 8);
    return Response.json({ ok: true, data: { lane } });
  }
  const stats = await graphStats();
  return Response.json({ ok: true, data: { stats } });
}
